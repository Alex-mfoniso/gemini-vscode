import * as vscode from 'vscode';
import { GeminiService } from './GeminiService';

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'gemini-coder.chatView';
  private _view?: vscode.WebviewView;
  private _undoStack: Array<{ uri: vscode.Uri, content: Uint8Array }> = [];

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _geminiService: GeminiService
  ) { }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri]
    };

    webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (data) => {
      switch (data.type) {
        case 'applyCode':
          {
            const code = data.value;
            const editor = vscode.window.activeTextEditor;
            if (editor) {
              editor.edit(editBuilder => {
                if (!editor.selection.isEmpty) {
                  editBuilder.replace(editor.selection, code);
                } else {
                  editBuilder.insert(editor.selection.active, code);
                }
              });
            }
            break;
          }
        case 'undo':
          {
            const lastChange = this._undoStack.pop();
            if (lastChange) {
              vscode.workspace.fs.writeFile(lastChange.uri, lastChange.content).then(() => {
                webviewView.webview.postMessage({ type: 'addMessage', value: `*Reverted last change to ${lastChange.uri.fsPath}*`, isUser: false });
              }, (err) => {
                webviewView.webview.postMessage({ type: 'addMessage', value: `❌ Undo failed: ${err.message}`, isUser: false });
              });
            } else {
              webviewView.webview.postMessage({ type: 'addMessage', value: `*Nothing to undo*`, isUser: false });
            }
            break;
          }
        case 'prompt':
          {
            const prompt = data.value;
            const image = data.image;
            if (!prompt && !image) { return; }

            let userDisplay = prompt;
            if (image) { userDisplay += "\n[Image Attached]"; }
            webviewView.webview.postMessage({ type: 'addMessage', value: userDisplay, isUser: true });

            let contextText = "\n\n--- WORKSPACE CONTEXT ---\n";
            const openDocuments = vscode.workspace.textDocuments;
            for (const doc of openDocuments) {
              if (doc.uri.scheme !== 'file') continue;
              contextText += `\nFile: ${doc.fileName}\n\`\`\`\n${doc.getText()}\n\`\`\`\n`;
            }

            const parts: any[] = [`${prompt}${contextText}`];
            if (image) {
              parts.push({
                inlineData: {
                  data: image.base64,
                  mimeType: image.mimeType
                }
              });
            }

            const executeAgentLoop = async (parts: any[]) => {
              try {
                webviewView.webview.postMessage({ type: 'setLoader', value: true });
                const responseText = await this._geminiService.generateAdvanced(parts);
                webviewView.webview.postMessage({ type: 'setLoader', value: false });

                try {
                  // More robust JSON extraction: find the first { and last }
                  let jsonStr = responseText.trim();
                  const firstBrace = jsonStr.indexOf('{');
                  const lastBrace = jsonStr.lastIndexOf('}');

                  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
                    jsonStr = jsonStr.substring(firstBrace, lastBrace + 1);
                  }

                  const parsed = JSON.parse(jsonStr);

                  if (parsed.action === 'write_file') {
                    webviewView.webview.postMessage({ type: 'addMessage', value: `*Agent is writing to ${parsed.path}...*`, isUser: false });

                    // Execute the file write!
                    const workspaceFolders = vscode.workspace.workspaceFolders;
                    if (workspaceFolders && workspaceFolders.length > 0) {
                      const rootUri = workspaceFolders[0].uri;

                      // Handle absolute vs relative paths
                      let fileUri: vscode.Uri;
                      if (parsed.path.includes(':') || parsed.path.startsWith('/') || parsed.path.startsWith('\\\\')) {
                        // Likely absolute path
                        fileUri = vscode.Uri.file(parsed.path);
                      } else {
                        // Relative path
                        fileUri = vscode.Uri.joinPath(rootUri, parsed.path);
                      }

                      // Backup before write for Undo
                      try {
                        const oldContent = await vscode.workspace.fs.readFile(fileUri);
                        this._undoStack.push({ uri: fileUri, content: oldContent });
                      } catch (e) {
                        // File might be new, no backup needed
                      }

                      const writeData = Buffer.from(parsed.content, 'utf8');
                      await vscode.workspace.fs.writeFile(fileUri, writeData);

                      webviewView.webview.postMessage({ type: 'addMessage', value: `✅ Successfully wrote ${parsed.path}`, isUser: false });

                      // Feedback loop
                      parts.push(responseText);
                      parts.push(`SYSTEM: File ${parsed.path} was successfully written to disk. What is your next action?`);
                      await executeAgentLoop(parts);
                    } else {
                      webviewView.webview.postMessage({ type: 'addMessage', value: `❌ Error: No workspace folder open.`, isUser: false });
                    }
                  } else if (parsed.action === 'message') {
                    webviewView.webview.postMessage({ type: 'addMessage', value: parsed.message, isUser: false });
                  } else {
                    // Fallback for unknown actions or if it's just a regular message masquerading as JSON
                    webviewView.webview.postMessage({ type: 'addMessage', value: responseText, isUser: false });
                  }
                } catch (e) {
                  // Not valid JSON or extraction failed - fallback to standard rendering
                  webviewView.webview.postMessage({ type: 'addMessage', value: responseText, isUser: false });
                }
              } catch (error: any) {
                webviewView.webview.postMessage({ type: 'setLoader', value: false });
                webviewView.webview.postMessage({ type: 'addMessage', value: `Error: ${error.message}`, isUser: false });
              }
            };

            await executeAgentLoop(parts);
            break;
          }
      }
    });
  }

  private _getHtmlForWebview(webview: vscode.Webview) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Gemini Coder</title>
  <style>
    body { font-family: var(--vscode-font-family); padding: 10px; color: var(--vscode-foreground); }
    #chat-container { display: flex; flex-direction: column; height: 100vh; }
    #messages { flex-grow: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
    .message { padding: 8px; border-radius: 4px; max-width: 90%; word-wrap: break-word; white-space: pre-wrap; font-family: monospace; }
    .user { align-self: flex-end; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .ai { align-self: flex-start; background: var(--vscode-editor-inactiveSelectionBackground); color: var(--vscode-foreground); border: 1px solid var(--vscode-widget-border); width: 100%; box-sizing: border-box; }
    #prompt-inputContainer { padding-bottom: 15px; display: flex; flex-direction: column; gap: 8px; }
    #prompt-input { width: 100%; box-sizing: border-box; padding: 8px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); resize: vertical; }
    .code-block-wrapper { position: relative; background: var(--vscode-editor-background); margin: 8px 0; border-radius: 4px; overflow: hidden; border: 1px solid var(--vscode-widget-border); }
    .code-block-wrapper pre { margin: 0; padding: 10px; overflow-x: auto; font-family: monospace; }
    .apply-btn { position: absolute; top: 4px; right: 4px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 4px 8px; border-radius: 2px; cursor: pointer; font-size: 11px; z-index: 10; }
    .apply-btn:hover { background: var(--vscode-button-hoverBackground); }
    #loader { display: none; padding: 10px; align-items: center; gap: 8px; font-style: italic; opacity: 0.8; }
    .spinner { width: 12px; height: 12px; border: 2px solid var(--vscode-foreground); border-top: 2px solid transparent; border-radius: 50%; animation: spin 1s linear infinite; }
    @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
    #toolbar { display: flex; gap: 8px; padding-bottom: 8px; }
    .toolbar-btn { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; padding: 4px 8px; border-radius: 2px; cursor: pointer; font-size: 11px; }
    .toolbar-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
  </style>
</head>
<body>
  <div id="chat-container">
    <div id="messages"></div>
    <div id="loader"><div class="spinner"></div> Gemini is thinking...</div>
    <div id="toolbar">
      <button class="toolbar-btn" id="undo-btn">Undo Last Edit</button>
    </div>
    <div id="prompt-inputContainer">
      <input type="file" id="image-input" accept="image/*" />
      <textarea id="prompt-input" rows="3" placeholder="Ask Gemini... (Press Enter to submit)"></textarea>
    </div>
  </div>
  <script>
    const vscode = acquireVsCodeApi();
    const messagesContainer = document.getElementById('messages');
    const input = document.getElementById('prompt-input');
    const imageInput = document.getElementById('image-input');
    const undoBtn = document.getElementById('undo-btn');

    undoBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'undo' });
    });

    let imageData = null;
    imageInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                const base64String = event.target.result.split(',')[1];
                imageData = { base64: base64String, mimeType: file.type };
            };
            reader.readAsDataURL(file);
        } else {
            imageData = null;
        }
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const text = input.value.trim();
        if (text || imageData) {
          vscode.postMessage({ type: 'prompt', value: text, image: imageData });
          input.value = '';
          imageInput.value = '';
          imageData = null;
        }
      }
    });

    function renderMarkdown(text) {
        const t3 = String.fromCharCode(96, 96, 96);
        const parts = text.split(new RegExp('(' + t3 + '[\\\\s\\\\S]*?' + t3 + ')', 'g'));
        const container = document.createElement('div');
        parts.forEach(part => {
            if (part.startsWith(t3) && part.endsWith(t3)) {
                const lines = part.substring(3, part.length - 3).split('\\n');
                const lang = lines.shift();
                const code = lines.join('\\n');
                
                const wrapper = document.createElement('div');
                wrapper.className = 'code-block-wrapper';
                
                const btn = document.createElement('button');
                btn.className = 'apply-btn';
                btn.textContent = 'Apply';
                btn.onclick = () => { vscode.postMessage({ type: 'applyCode', value: code }); };
                
                const pre = document.createElement('pre');
                const codeEl = document.createElement('code');
                codeEl.textContent = code;
                pre.appendChild(codeEl);
                
                wrapper.appendChild(btn);
                wrapper.appendChild(pre);
                container.appendChild(wrapper);
            } else {
                const p = document.createElement('span');
                p.textContent = part;
                container.appendChild(p);
            }
        });
        return container;
    }

    window.addEventListener('message', event => {
      const message = event.data;
      if (message.type === 'addMessage') {
        const div = document.createElement('div');
        div.className = 'message ' + (message.isUser ? 'user' : 'ai');
        if (message.isUser) {
           div.textContent = message.value;
        } else {
           div.appendChild(renderMarkdown(message.value));
        }
        messagesContainer.appendChild(div);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
      } else if (message.type === 'setLoader') {
        document.getElementById('loader').style.display = message.value ? 'flex' : 'none';
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
      }
    });
  </script>
</body>
</html>`;
  }
}

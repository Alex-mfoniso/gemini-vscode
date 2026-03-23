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
    :root {
      --chat-bg: var(--vscode-sideBar-background);
      --message-ai-bg: var(--vscode-editor-inactiveSelectionBackground);
      --message-user-bg: var(--vscode-button-background);
      --message-user-fg: var(--vscode-button-foreground);
      --border-color: var(--vscode-widget-border);
      --input-bg: var(--vscode-input-background);
      --input-fg: var(--vscode-input-foreground);
      --input-border: var(--vscode-input-border);
      --accent-gradient: linear-gradient(135deg, #6366f1 0%, #a855f7 50%, #ec4899 100%);
      --glass-bg: rgba(255, 255, 255, 0.05);
      --glass-border: rgba(255, 255, 255, 0.1);
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      padding: 0;
      margin: 0;
      color: var(--vscode-foreground);
      background-color: var(--chat-bg);
      overflow: hidden;
      height: 100vh;
      display: flex;
      flex-direction: column;
    }

    /* Custom Scrollbar */
    ::-webkit-scrollbar { width: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--vscode-scrollbarSlider-background); border-radius: 10px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--vscode-scrollbarSlider-hoverBackground); }

    header {
      padding: 12px 16px;
      background: var(--accent-gradient);
      color: white;
      font-weight: 600;
      font-size: 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      z-index: 100;
      letter-spacing: 0.5px;
    }

    #chat-container {
      display: flex;
      flex-direction: column;
      flex-grow: 1;
      height: calc(100vh - 44px);
      position: relative;
    }

    #messages {
      flex-grow: 1;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 16px;
      padding-bottom: 120px; /* Space for fixed input */
      scroll-behavior: smooth;
    }

    .message {
      padding: 12px 14px;
      border-radius: 12px;
      max-width: 85%;
      word-wrap: break-word;
      font-size: 13px;
      line-height: 1.5;
      position: relative;
      animation: fadeInUp 0.3s ease-out forwards;
      opacity: 0;
      transform: translateY(10px);
      box-shadow: 0 2px 8px rgba(0,0,0,0.05);
    }

    @keyframes fadeInUp {
      to { opacity: 1; transform: translateY(0); }
    }

    .user {
      align-self: flex-end;
      background: var(--message-user-bg);
      color: var(--message-user-fg);
      border-bottom-right-radius: 2px;
    }

    .ai {
      align-self: flex-start;
      background: var(--message-ai-bg);
      color: var(--vscode-foreground);
      border: 1px solid var(--border-color);
      border-bottom-left-radius: 2px;
      width: 92%;
    }

    #input-section {
      position: absolute;
      bottom: 0;
      left:0; right: 0;
      padding: 16px;
      background: var(--chat-bg);
      border-top: 1px solid var(--border-color);
      backdrop-filter: blur(10px);
      background: rgba(var(--vscode-sideBar-background-rgb), 0.85);
    }

    #input-container {
      background: var(--input-bg);
      border: 1px solid var(--input-border);
      border-radius: 8px;
      display: flex;
      flex-direction: column;
      padding: 8px;
      transition: border-color 0.2s;
    }

    #input-container:focus-within {
      border-color: #6366f1;
      box-shadow: 0 0 0 1px #6366f1;
    }

    #prompt-input {
      width: 100%;
      box-sizing: border-box;
      padding: 4px;
      background: transparent;
      color: var(--input-fg);
      border: none;
      resize: none;
      font-family: inherit;
      font-size: 13px;
      outline: none;
      min-height: 24px;
      max-height: 150px;
    }

    #image-input-label {
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 6px;
      border-radius: 4px;
      color: var(--vscode-foreground);
      opacity: 0.6;
      transition: opacity 0.2s, background 0.2s;
    }

    #image-input-label:hover {
      opacity: 1; background: var(--glass-bg);
    }

    #image-input { display: none; }

    #controls {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 4px;
    }

    .action-btn {
      background: transparent;
      border: none;
      color: var(--vscode-foreground);
      padding: 4px 8px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 11px;
      display: flex;
      align-items: center;
      gap: 4px;
      opacity: 0.7;
      transition: all 0.2s;
    }

    .action-btn:hover {
      opacity: 1;
      background: var(--glass-bg);
    }

    .send-btn {
      background: var(--accent-gradient);
      color: white;
      border: none;
      border-radius: 4px;
      padding: 4px 12px;
      font-weight: 500;
      cursor: pointer;
      font-size: 12px;
      opacity: 0.9;
    }

    .send-btn:hover {
      opacity: 1;
      transform: scale(1.05);
    }

    /* Markdown styling */
    .ai-content { font-family: inherit; }
    .ai-content h1, .ai-content h2 { font-size: 1.1em; margin: 8px 0; }
    .ai-content p { margin: 4px 0; }
    .ai-content code:not(pre code) {
      background: rgba(128,128,128,0.2);
      padding: 2px 4px;
      border-radius: 3px;
      font-family: var(--vscode-editor-font-family);
    }

    /* Code Block wrapper */
    .code-wrapper {
      margin: 12px 0;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid var(--border-color);
      background: var(--vscode-editor-background);
    }
    .code-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 12px;
      background: rgba(128,128,128,0.1);
      border-bottom: 1px solid var(--border-color);
      font-size: 11px;
      color: var(--vscode-foreground);
      font-family: var(--vscode-editor-font-family);
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .code-actions { display: flex; gap: 8px; }
    .code-btn {
      background: transparent;
      border: 1px solid var(--border-color);
      color: var(--vscode-foreground);
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 10px;
      cursor: pointer;
      transition: all 0.2s;
    }
    .code-btn:hover {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    pre { margin: 0; padding: 12px; overflow-x: auto; font-family: var(--vscode-editor-font-family); font-size: 12px; }

    #loader {
      display: none;
      padding: 16px;
      gap: 12px;
      align-items: center;
      justify-content: center;
    }

    .dot-pulse {
      position: relative;
      left: -9999px;
      width: 6px;
      height: 6px;
      border-radius: 5px;
      background-color: #6366f1;
      color: #6366f1;
      box-shadow: 9999px 0 0 -5px;
      animation: dotPulse 1.5s infinite linear;
    }

    @keyframes dotPulse {
      0% { box-shadow: 9999px 0 0 -5px; }
      30% { box-shadow: 9999px 0 0 2px; }
      60%, 100% { box-shadow: 9999px 0 0 -5px; }
    }

    .placeholder-pulse {
       color: #6366f1;
       font-size: 12px;
       font-weight: 500;
       animation: textFade 1.5s infinite ease-in-out;
    }
    @keyframes textFade { 0%, 100% { opacity: 0.4; } 50% { opacity: 1; } }

    /* Image Preview */
    #image-preview-container {
      display: none;
      padding: 8px;
      position: relative;
    }
    #image-preview {
      max-width: 60px;
      max-height: 60px;
      border-radius: 4px;
      border: 1px solid var(--border-color);
    }
    .remove-image {
      position: absolute;
      top: 0; right: 0;
      background: #ef4444;
      color: white;
      border-radius: 50%;
      width: 16px; height: 16px;
      display: flex; align-items: center; justify-content: center;
      font-size: 10px; cursor: pointer;
    }
  </style>
</head>
<body>
  <header>
    <span>Gemini Coder</span>
    <button class="action-btn" id="clear-btn" style="color:white; opacity:1;">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
    </button>
  </header>

  <div id="chat-container">
    <div id="messages">
      <div class="message ai">
        <div class="ai-content">Hello! I'm Gemini Coder. How can I help you build today?</div>
      </div>
    </div>

    <div id="loader">
      <div class="dot-pulse"></div>
      <div class="placeholder-pulse">Thinking...</div>
    </div>

    <div id="input-section">
      <div id="image-preview-container">
        <img id="image-preview" src="#" />
        <div class="remove-image" id="remove-image">×</div>
      </div>

      <div id="input-container">
        <textarea id="prompt-input" rows="1" placeholder="Type a message..."></textarea>
        
        <div id="controls">
          <div style="display:flex; gap: 4px;">
            <label id="image-input-label" for="image-input" title="Attach image">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>
              <input type="file" id="image-input" accept="image/*" />
            </label>
            <button class="action-btn" id="undo-btn" title="Undo Last edit">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7v6h6"></path><path d="M3 13a9 9 0 1 0 3-7.7L3 13z"></path></svg>
                Undo
            </button>
          </div>
          <button class="send-btn" id="send-btn">Send</button>
        </div>
      </div>
    </div>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    const messagesContainer = document.getElementById('messages');
    const input = document.getElementById('prompt-input');
    const imageInput = document.getElementById('image-input');
    const imagePreviewContainer = document.getElementById('image-preview-container');
    const imagePreview = document.getElementById('image-preview');
    const removeImageBtn = document.getElementById('remove-image');
    const undoBtn = document.getElementById('undo-btn');
    const clearBtn = document.getElementById('clear-btn');
    const sendBtn = document.getElementById('send-btn');
    const loader = document.getElementById('loader');

    let imageData = null;

    // Auto-resize textarea
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
    });

    function sendMessage() {
      const text = input.value.trim();
      if (text || imageData) {
        vscode.postMessage({ type: 'prompt', value: text, image: imageData });
        input.value = '';
        input.style.height = 'auto';
        resetImage();
      }
    }

    sendBtn.addEventListener('click', sendMessage);

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    imageInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                const base64String = event.target.result.split(',')[1];
                imageData = { base64: base64String, mimeType: file.type };
                imagePreview.src = event.target.result;
                imagePreviewContainer.style.display = 'block';
            };
            reader.readAsDataURL(file);
        }
    });

    function resetImage() {
        imageData = null;
        imageInput.value = '';
        imagePreviewContainer.style.display = 'none';
        imagePreview.src = '#';
    }

    removeImageBtn.addEventListener('click', resetImage);

    undoBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'undo' });
    });

    clearBtn.addEventListener('click', () => {
      messagesContainer.innerHTML = '';
      const div = document.createElement('div');
      div.className = 'message ai';
      div.innerHTML = '<div class="ai-content">Chat cleared. How can I help?</div>';
      messagesContainer.appendChild(div);
    });

    function renderMarkdown(text) {
        const t3 = String.fromCharCode(96, 96, 96);
        const parts = text.split(new RegExp('(' + t3 + '[\\\\s\\\\S]*?' + t3 + ')', 'g'));
        const container = document.createElement('div');
        container.className = 'ai-content';

        parts.forEach(part => {
            if (part.startsWith(t3) && part.endsWith(t3)) {
                const lines = part.substring(3, part.length - 3).split('\\n');
                let lang = lines.shift().trim() || 'code';
                const code = lines.join('\\n');
                
                const wrapper = document.createElement('div');
                wrapper.className = 'code-wrapper';
                
                const header = document.createElement('div');
                header.className = 'code-header';
                header.innerHTML = '<span>' + lang + '</span>';
                
                const actions = document.createElement('div');
                actions.className = 'code-actions';
                
                const copyBtn = document.createElement('button');
                copyBtn.className = 'code-btn';
                copyBtn.textContent = 'Copy';
                copyBtn.onclick = () => {
                    navigator.clipboard.writeText(code);
                    copyBtn.textContent = 'Copied!';
                    setTimeout(() => copyBtn.textContent = 'Copy', 2000);
                };

                const applyBtn = document.createElement('button');
                applyBtn.className = 'code-btn';
                applyBtn.textContent = 'Apply';
                applyBtn.onclick = () => { vscode.postMessage({ type: 'applyCode', value: code }); };
                
                actions.appendChild(copyBtn);
                actions.appendChild(applyBtn);
                header.appendChild(actions);
                
                const pre = document.createElement('pre');
                const codeEl = document.createElement('code');
                codeEl.textContent = code;
                pre.appendChild(codeEl);
                
                wrapper.appendChild(header);
                wrapper.appendChild(pre);
                container.appendChild(wrapper);
            } else if (part.trim()) {
                const p = document.createElement('div');
                // Enhanced regex for basic markdown
                p.innerHTML = part
                  .replace(/\\*\\*(.*?)\\*\\*/g, '<b>$1</b>')
                  .replace(/\\*(.*?)\\*/g, '<i>$1</i>')
                  .replace(/^\s*-\s+(.*)$/gm, '<li>$1</li>') // lists
                  .replace(/\[(.*?)\]\((.*?)\)/g, '<a href="$2" style="color: #6366f1;">$1</a>') // links
                  .replace(/\\n/g, '<br/>');
                
                // Wrap <li> in <ul> if needed
                if (p.innerHTML.includes('<li>')) {
                    p.innerHTML = '<ul>' + p.innerHTML + '</ul>';
                }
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
        loader.style.display = message.value ? 'flex' : 'none';
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
      }
    });
  </script>
</body>
</html>`;
  }
}

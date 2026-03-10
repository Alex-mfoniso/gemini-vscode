import * as vscode from 'vscode';
import { GeminiService } from './GeminiService';
import { ChatViewProvider } from './ChatViewProvider';
import { InlineCompletionProvider } from './InlineCompletionProvider';

export function activate(context: vscode.ExtensionContext) {
    console.log('Gemini Coder is now active!');

    const geminiService = new GeminiService();

    const chatProvider = new ChatViewProvider(context.extensionUri, geminiService);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chatProvider)
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('geminiCoder.focusChat', () => {
            vscode.commands.executeCommand('gemini-coder.chatView.focus');
        })
    );

    const inlineCompletionProvider = new InlineCompletionProvider(geminiService);
    context.subscriptions.push(
        vscode.languages.registerInlineCompletionItemProvider(
            { pattern: '**' },
            inlineCompletionProvider
        )
    );
}

export function deactivate() { }

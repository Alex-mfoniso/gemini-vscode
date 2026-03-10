import * as vscode from 'vscode';
import { GeminiService } from './GeminiService';

export class InlineCompletionProvider implements vscode.InlineCompletionItemProvider {
    constructor(private readonly _geminiService: GeminiService) { }

    public async provideInlineCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        context: vscode.InlineCompletionContext,
        token: vscode.CancellationToken
    ): Promise<vscode.InlineCompletionItem[] | vscode.InlineCompletionList | null> {

        // Simple debouncing / fast exit if document is too large or we get cancelled
        if (token.isCancellationRequested) { return null; }

        const textBeforeCursor = document.getText(
            new vscode.Range(new vscode.Position(0, 0), position)
        );
        const textAfterCursor = document.getText(
            new vscode.Range(position, new vscode.Position(document.lineCount, 0))
        );

        const prompt = `You are an expert AI coding assistant. Complete the following code. DO NOT wrap the output in markdown code blocks. Output ONLY the code to be inserted at the cursor, nothing else. Provide only the prediction, without any explanation.
    
<code_before>
${textBeforeCursor}
</code_before>

<code_after>
${textAfterCursor}
</code_after>

Output the exact code to be placed between <code_before> and <code_after>. Make sure to respect the indentation and syntax of the surrounding code.`;

        try {
            const completionText = await this._geminiService.generateText(prompt);

            let cleanedText = completionText;
            if (cleanedText.startsWith('\`\`\`')) {
                const lines = cleanedText.split('\\n');
                if (lines.length >= 2) {
                    lines.shift();
                    if (lines[lines.length - 1].startsWith('\`\`\`')) {
                        lines.pop();
                    }
                    cleanedText = lines.join('\\n');
                }
            }

            if (!cleanedText) { return null; }

            const item = new vscode.InlineCompletionItem(cleanedText, new vscode.Range(position, position));
            return [item];
        } catch (error) {
            console.error("Gemini completion error", error);
            return null;
        }
    }
}

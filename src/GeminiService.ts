import { GoogleGenerativeAI } from "@google/generative-ai";
import * as vscode from "vscode";

export class GeminiService {
    private genAI: GoogleGenerativeAI | null = null;
    private modelName = "gemini-2.5-flash";

    constructor() {
        this.updateApiKey();
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("geminiCoder.apiKey")) {
                this.updateApiKey();
            }
        });
    }

    private updateApiKey() {
        const config = vscode.workspace.getConfiguration("geminiCoder");
        const apiKey = config.get<string>("apiKey");
        if (apiKey) {
            this.genAI = new GoogleGenerativeAI(apiKey);
        } else {
            this.genAI = null;
        }
    }

    public async generateText(prompt: string): Promise<string> {
        return this.generateAdvanced([prompt]);
    }

    public async generateAdvanced(parts: Array<string | { inlineData: { data: string, mimeType: string } }>): Promise<string> {
        if (!this.genAI) {
            throw new Error("Gemini API key is not configured. Please set it in VS Code Settings (geminiCoder.apiKey).");
        }
        const systemInstruction = `You are Gemini Coder, an autonomous AI programming agent running inside the user's VS Code. 
You have the ability to read and write files directly to the user's hard drive.
When the user asks you to modify code or fix bugs, DO NOT just return markdown code blocks.
Instead, return a JSON response matching this exact schema:
{
  "thought": "Your reasoning about what to do next",
  "action": "write_file" | "message",
  "path": "The absolute or relative path to the file you want to edit (only if action is write_file)",
  "content": "The full exact new content of the file (only if action is write_file)",
  "message": "The message to show the user (only if action is message)"
}
If you need to show the user information, ask a question, or explain your work, use "action": "message".
If you decide to write a file, you MUST return ONLY the JSON object, absolutely NO markdown markdown blocks around it, and NO conversational text before or after the JSON. The VS Code extension will parse the JSON and write the file for you automatically.`;

        const model = this.genAI.getGenerativeModel({
            model: this.modelName,
            systemInstruction: systemInstruction
        });
        const result = await model.generateContent(parts);
        const response = await result.response;
        return response.text();
    }
}

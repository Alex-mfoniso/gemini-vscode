# Gemini Coder - AI Autonomous Programming Assistant

Gemini Coder is a powerful, free VS Code extension that integrates Google's Gemini AI directly into your coding workflow. It goes beyond simple chat to provide autonomous file editing, multimodal image processing, and intelligent code completions.

## ✨ Features

-   **🤖 Autonomous Agent Mode**: Ask Gemini to "Add a new feature" or "Fix this bug," and it will autonomously write the necessary code changes directly to your files across the workspace.
-   **💬 Advanced Chat Sidebar**: A dedicated interface for chatting with Gemini, including full workspace context (reads all your open files automatically).
-   **🖼️ Multimodal Vision**: Upload screenshots or UI designs directly into the chat for Gemini to analyze and implement.
-   **⚡ Inline Code Completions**: Get "ghost text" suggestions while you type, similar to GitHub Copilot.
-   **↩️ Undo Last Edit**: Easily revert any file change made by the AI agent with a single click.
-   **✅ Apply Code Fixes**: Manually apply code suggestions from chat blocks into your active editor.

## 🚀 Getting Started

### Prerequisites

-   [Visual Studio Code](https://code.visualstudio.com/)
-   [Node.js](https://nodejs.org/) (v16 or higher)
-   [Gemini API Key](https://aistudio.google.com/app/apikey) (Free)

### Installation

1.  Clone the repository:
    ```bash
    git clone https://github.com/your-repo/gemini-coder.git
    cd gemini-coder
    ```
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Compile the extension:
    ```bash
    npm run compile
    ```

### Running Locally

1.  Open the project folder in VS Code.
2.  Press **F5** to launch the **Extension Development Host**.
3.  In the new VS Code window that opens:
    -   Go to **Settings** (`Ctrl + ,`).
    -   Search for `geminiCoder.apiKey`.
    -   Paste your Gemini API key.
4.  Open the **Gemini Coder** icon (Sparkle icon) in the Activity Bar to start chatting!

## ⚙️ Configuration

-   `geminiCoder.apiKey`: Your Google Gemini API Key.

## 🛠️ Built With

-   [Google Generative AI SDK](https://github.com/google-gemini/generative-ai-js)
-   VS Code Extension API
-   TypeScript
-   Webpack (with Browserify Polyfills for Node core support)

## 📜 License

MIT

# Setting up the chat

The chat uses a free AI model that runs on this laptop in **Ollama**, a free program for running AI models yourself.
It costs nothing, needs no account, works offline and sends nothing to the internet. It works only on a computer
where these steps have been done, and not on a phone.

## Once
1. Install Ollama from [ollama.com](https://ollama.com/download) and open it.
2. Make the chat's model. In PowerShell, from this folder (it downloads 3.3 GB the first time):
   ```powershell
   ollama create pomegranate-chat -f chat.Modelfile
   ```
3. Let the live app talk to Ollama, which turns websites away unless they're on its list. In PowerShell:
   ```powershell
   [Environment]::SetEnvironmentVariable('OLLAMA_ORIGINS', 'https://matthewtang29.github.io', 'User')
   ```
   Then right-click Ollama's icon by the clock → **Quit**, and open Ollama again from the Start menu.
   This lets in every page at that address and no other website. If you already use `OLLAMA_ORIGINS` for something
   else, put both addresses in, with a comma between.
4. In Pomegranate, open **Chat** → **Turn on the chat**. If the browser asks whether the site may connect to apps on
   this device or your local network, choose **Allow**.

## Good to know
- The first question after a while is slow, because the model has to load: up to 45 seconds in our tests. After that
  an answer takes about 6 seconds with a short task list and about 15 seconds with 30 tasks. It uses about 4 GB of
  memory, and gives it back after 5 minutes without a question.
- It's a small model and gets things wrong now and then, sometimes in a way that sounds right. Read each change before
  you press Approve, and check the Tasks page when an answer matters.
- "The AI isn't running": open Ollama from the Start menu. If it's already open, the browser may be blocking it: click the
  icon left of the web address and allow the site to connect to apps on this device or your local network.
- "Doesn't let this page in yet": step 3, including quitting and reopening Ollama.
- "The model isn't installed yet": step 2.
- To remove it all: `ollama rm pomegranate-chat qwen3.5:4b-q4_K_M`, delete `OLLAMA_ORIGINS` from your environment
  variables, and turn the chat off in the app.

Tests, with made-up data and a stand-in for the AI: open `chat-tests.html` from a local server.

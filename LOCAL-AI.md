# Use Geostrat AI locally

## On the Windows computer with the models

Open **Start Geostrat AI.cmd**. The workspace opens at `http://127.0.0.1:8787/` with **Local AI** selected. Once the header shows **Local AI**, you can chat, generate images and videos, create PowerPoint decks, and build code or websites. The models run on this computer and need no cloud API key.

Local video adds camera motion to an uploaded image or to an image generated on the computer. The MP4 is silent. Local chat accepts text and text files. To analyze attached pictures, choose a vision-capable cloud provider in Engine settings.

## Call Local AI from Python

Open **Start Geostrat AI API.cmd**. It starts the Python API and launches the Local AI workspace if needed. The API runs on this computer and uses the installed Local AI model. It uses the Python standard library and requires no API key.

- `GET http://127.0.0.1:8791/health` reports whether the model is ready. A 503 response means the workspace is starting or unavailable.
- `POST http://127.0.0.1:8791/api/chat` accepts `{"text": "Your question"}` and returns `{"text": "The answer", "model": "geostrat-local"}`. For a conversation, send `messages` with an optional system turn and alternating user and assistant turns, ending with the new user turn.

```python
import json
from urllib.request import Request, urlopen

request = Request(
    "http://127.0.0.1:8791/api/chat",
    data=json.dumps({"text": "What is the capital of West Bengal?"}).encode("utf-8"),
    headers={"Content-Type": "application/json"},
)
with urlopen(request, timeout=245) as response:
    print(json.load(response)["text"])
```

## On a phone or another computer on the same Wi-Fi

1. Keep **Start Geostrat AI.cmd** running on the computer with the models.
2. In Geostrat AI, select the phone icon titled **Connect phone**.
3. Scan the QR image with your phone camera and open the result. You can also use **Copy link** to open it on another device.

Each link works once for up to ten minutes. The browser stays paired for twelve hours. Choose **New QR link** to pair another device. Keep the computer and phone on the same Wi-Fi while using Local AI.

## From the GitHub Pages site

GitHub Pages supports **Browser AI** on the device you are using. It calculates arithmetic locally and uses Wikipedia and Wikidata for common factual questions, with links to the sources. General chat and writing use an on-device model with a first download of about 182 MB. An optional shared cloud service can make Gemini and ChatGPT available from the same page.

For the full Local AI workspace, open **More workspace actions**, choose **Open full Local AI**, then select **Open Local AI on this computer**. For a phone on the same Wi-Fi, scan the QR image under **Connect phone** from the computer’s workspace.

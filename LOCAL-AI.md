# Use Geostrat AI locally

## On the Windows computer with the models

Open **Start Geostrat AI.cmd**. The workspace opens at `http://127.0.0.1:8787/` with **Local AI** selected. Once the header shows **Local AI**, you can chat, generate images and videos, create PowerPoint decks, and build code or websites. The models run on this computer and need no cloud API key.

Local video adds camera motion to an uploaded image or to an image generated on the computer. The MP4 is silent. Local chat accepts text and text files. To analyze attached pictures, choose a vision-capable cloud provider in Engine settings.

## On a phone or another computer on the same Wi-Fi

1. Keep **Start Geostrat AI.cmd** running on the computer with the models.
2. Open **Start Geostrat AI on Wi-Fi.cmd** on that computer. Keep that Wi-Fi launcher running while other devices use it.
3. Open the Wi-Fi address shown by the launcher on the phone or other computer. Enter the access code from `%LOCALAPPDATA%\GeostratAI\wifi-access-code.txt` when the site asks for it.

The Wi-Fi address uses the host computer’s private IP address, which can change. The access code lets the device use the model, so share it only with people you want to have access. Devices must be on a network that allows them to reach one another.

## From the GitHub Pages site

GitHub Pages serves the interface. Local AI needs a connection to the computer running the models. In **Engine settings**, choose **Local AI** and enter the Wi-Fi address and access code. A browser may ask for permission to access the local network. If the browser blocks that connection, open the Wi-Fi workspace directly using the link in Engine settings.

For devices on a different network, make the authenticated Local AI gateway reachable at an HTTPS origin you control. With the local workspace running, `node local-access.cjs` starts the gateway on the host’s loopback port 8789 for use behind an HTTPS reverse proxy or private tunnel. Set `GEOSTRAT_DEVICE_TOKEN` to a long random access code, and set `GEOSTRAT_SITE_ORIGIN` if your frontend uses a custom domain. Enter the HTTPS origin and access code in Engine settings.

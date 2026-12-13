# Connect Gemini, ChatGPT, and Claude to Geostrat AI

Open **Engine settings** to choose the model provider for Chat, Code, and Websites. **Compare** sends the same prompt to two selected models and displays each reply separately.

## Public Geostrat AI and creative tools

[Geostrat AI](https://geostratai.dpdns.org/) uses the same hosted AI service as the [Cloudflare Pages address](https://geostratai.pages.dev/) and the [GitHub Pages address](https://indiangeostrat.github.io/GeostratAI/). The Worker config lists all three allowed site origins.

The Cloudflare Pages site uses Direct Upload. To refresh it, upload the published `index.html`, `guide.html`, `browser-ai-tools.js`, `browser-ai-worker.js`, and `browser-video.js` files to the `geostratai` project.

Visitors can open the website and use Geostrat AI chat, Image Studio, Video Studio, Code, Websites, and PowerPoint with no API key or Wi-Fi pairing. The site uses the Cloudflare Worker configured by `wrangler.jsonc` for text and image generation. The deployed Worker runs independently of the Windows PC.

Video Studio exports a silent MP4 with push, pull, or pan motion. It can generate the source image online from a description or animate a picture selected from the device. The browser encodes the MP4 in either portrait or landscape orientation. Cloudflare's Free plan applies a daily usage limit to text and image generation. Browser AI can handle simple text when the hosted service is unavailable, and Video Studio can animate an uploaded picture locally.

To redeploy, use Wrangler with the provided configuration and set the `geostrat-shared-ai` meta tag in `index.html` to the deployed Worker HTTPS origin. The Worker binds Cloudflare Workers AI and the two request limits defined in `wrangler.jsonc`. See [Workers AI pricing and daily allocation](https://developers.cloudflare.com/workers-ai/platform/pricing/).

Open **Apps** from the composer’s **+** menu to preview a public GitHub README and attach it to a chat. The same dialog offers device sharing, a Markdown download fallback, and an email draft from the latest answer.

The Python gateway is available for a PC-hosted deployment. Start the Local AI workspace, run `py -3 geostrat_public_api.py`, and expose only `http://127.0.0.1:8792` through your HTTPS proxy. Set the proxy's origin host header to `127.0.0.1:8792`. This gateway serves text chat and depends on the PC staying online.

## Shared Gemini and ChatGPT on GitHub Pages

The published website can use **Browser AI** immediately for basic text chat. The first use downloads its model. Shared Gemini and ChatGPT can also be enabled for all visitors through the HTTPS Worker in this repository.

1. Deploy `shared-ai-worker.mjs` to a Cloudflare account using the provided `wrangler.jsonc`.
2. Set `GEMINI_API_KEY` and/or `OPENAI_API_KEY` using the Worker’s secret settings. A Gemini key must belong to a project with generation credits available. ChatGPT requires a separate OpenAI API key.
3. Set the `geostrat-shared-ai` meta tag in `index.html` to the Worker’s HTTPS origin and publish the change to GitHub Pages. Use only the origin, including the protocol. The published website discovers the configured providers when it opens.

The shared Worker supports text chat, code, websites, and structured Gemini requests for slides and research. It accepts requests from the configured website and limits request frequency per visitor and per Cloudflare location. Set usage limits in the provider account before making the service public. The Worker settings hold the keys.

Cloud images and video remain available with a compatible personal Gemini connection. The Local AI workspace also provides creative tools on the computer and through its Wi-Fi QR link.

If a connected cloud provider hits a billing, quota, or availability error during text chat, Geostrat AI can finish the same reply using the connected Local AI workspace or Browser AI. The engine indicator shows which assistant answered. Select the cloud provider again in Engine settings to retry it.

## Gemini

Select **Google Gemini**, enter your Gemini API key, and apply the settings. You can select the text model and enable Google Search grounding for chat. The Gemini connection also powers cloud image generation, video and audio, slides, and research. Provider access and billing can vary by feature.

## ChatGPT and Claude on the published site

GitHub Pages serves the website. Run `cloud-ai.cjs` on an HTTPS host that supports Node.js 22 or newer. The relay uses Node.js built-in modules, so it has no package installation step. Start it with `node cloud-ai.cjs`.

Set these environment variables in the host’s secret settings:

| Variable | Value |
| --- | --- |
| `OPENAI_API_KEY` | OpenAI API key. Set this to enable ChatGPT. |
| `ANTHROPIC_API_KEY` | Anthropic API key. Set this to enable Claude. |
| `GEOSTRAT_RELAY_TOKEN` | A long, random access token of your choice. The browser uses it to connect to the relay. |
| `GEOSTRAT_SITE_ORIGIN` | Set this for a custom frontend domain. The default is `https://indiangeostrat.github.io`. Use the origin without a repository path. |
| `GEOSTRAT_OPENAI_MODEL` | Optional OpenAI model override. The default is `gpt-5.4-mini`. |
| `GEOSTRAT_CLAUDE_MODEL` | Optional Claude model override. The default is `claude-sonnet-5-5`. |
| `PORT` | The relay listens on the host-provided port, or 8080 by default. |

On the published site, select **ChatGPT (OpenAI)** or **Claude (Anthropic)** in **Engine settings**. Enter the server’s public HTTPS origin and the relay access token. The page remembers the server address in its local workspace and keeps the access token in memory until reload. Provider API keys stay on the relay. Give the relay token only to people authorized to use those API accounts.

## ChatGPT and Claude on the local workspace

Set the provider API keys in your environment and restart `Start Geostrat AI.cmd`. The local workspace uses its own loopback relay, so you can select ChatGPT or Claude without entering a server URL or relay token.

# Advertising on Geostrat AI

The public guide has a single responsive display ad placement. The workspace welcome screen has a separate direct sponsorship placement. Both are hidden until configured. The workspace loads no advertising script.

## Google AdSense

1. Create your [Google AdSense account](https://adsense.google.com/start/) and complete Google's account and payments setup yourself. The publisher ID and ad unit ID are public identifiers. Keep passwords, verification codes, and payment details private.
2. In **Sites**, add the site hostname. If using the current GitHub Pages address, the hostname is `indiangeostrat.github.io`. The live workspace is under `/GeostratAI/`. Enter your public publisher ID in the `google-adsense-account` meta tag in `guide.html`. If Google checks the hostname root for ownership, publish the same verification there. [Site verification and review](https://support.google.com/adsense/answer/7584263?hl=en)
3. Publish the seller line provided by AdSense at the hostname root, such as `https://indiangeostrat.github.io/ads.txt`. The project path `/GeostratAI/ads.txt` does not put it at that address. On GitHub Pages, a user site named `indiangeostrat.github.io` can serve the root file. Keep any existing seller lines. [Ads.txt crawling](https://support.google.com/adsense/answer/7679060) · [GitHub Pages user sites](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)
4. Configure the consent message in AdSense **Privacy & messaging** for applicable audiences. Google's certified CMP is available there. Request site review and wait for **Ready** before enabling the display ad. [Consent requirements](https://support.google.com/adsense/answer/13554116?hl=en)
5. Create a responsive display ad unit and fill its public slot ID into `data-ad-slot` in `guide.html`. Use manual ad units for the guide. The guide contains the public content and privacy notice. [Display ad units](https://support.google.com/adsense/answer/9274025?hl=en)

Site approval and actual ad fills are determined by Google. If the workspace becomes primarily a commercial service, use hosting that permits that use. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

## Direct sponsorship

Agree on the placement and payment with the advertiser. Set `WELCOME_SPONSOR` in `index.html` to an object with `name`, `description`, and `url` for the advertiser's approved public HTTPS destination. The card is labelled Sponsored and appears on the welcome screen before a conversation begins.

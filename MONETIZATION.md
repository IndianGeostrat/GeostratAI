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

## Donations

The **Donate** option opens a support dialog. Configure either `geostrat-donation-upi` for a direct merchant UPI payment or `geostrat-donation-checkout` for hosted checkout.

The current dialog uses a QR-only image regenerated from the payment code supplied by the site owner. It displays the scannable code and a save button without the profile image, name, or written UPI ID from the original artwork. An approved merchant link supersedes the QR when configured.

For direct UPI, set `geostrat-donation-upi` in `index.html` to the reusable `upi://pay` link issued by the approved business payment provider. Confirm that UPI apps and payment receipts identify the approved business. The dialog opens the UPI link on a compatible device and shows its business UPI ID for manual entry. [Google Pay merchant UPI verification](https://support.google.com/console/answer/10945206?hl=en)

To enable checkout, use an approved, reusable merchant payment page that accepts Google Pay. Review the payer-facing checkout, Google Pay confirmation, and receipt to confirm that they show the approved business name. Set the `geostrat-donation-checkout` meta tag in `index.html` to the public HTTPS payment-page link and publish the workspace. Keep all merchant credentials in the payment provider’s dashboard. [Google Pay for Indian merchants](https://developers.google.com/pay/india/api/web/getting-started)

Personal Google Pay transfers display the bank-registered name to the payer under NPCI beneficiary-name rules. [NPCI UPI circular](https://www.npci.org.in/uploads/UPI_OC_No_101_A_FY_2025_26_Strengthening_beneficiary_name_verification_and_display_during_UPI_transactions_eb7bd7ed72.pdf)

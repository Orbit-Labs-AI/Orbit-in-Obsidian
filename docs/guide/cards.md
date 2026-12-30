# Show links as cards

English | [简体中文](cards.zh-CN.md)

Orbit turns standalone web links into clean preview cards while keeping plain Markdown in your note, and lets you control how they look and when they go online.

## Make a card

Paste a web address on an empty line to insert a link card without changing your surrounding text; inside a sentence, Orbit inserts a short link instead, with a strip beside it to switch forms. You can also put the cursor on any standalone link and run **Turn a link into a card or back**. X posts become cards from their bare address alone, while other links use the `card` title (for example `[Field guide](https://example.org/guide "card")`). Links inside code, math, comments, properties, or marked `nocard` stay plain text.

## Which links can be cards

Orbit draws cards for X posts (with text, up to four uncropped photos, inline video, quotes, link previews, articles, community notes, and counts), GitHub repositories, issues, pull requests and commits, and any public `https` web page. To load a preview, Orbit checks with Cloudflare, or AliDNS if Cloudflare does not answer, that the site's addresses are public; the resolver sees the site's name, never the page or your note. Through a proxy, Orbit asks the proxy to connect by the site's name; on a fake-IP TUN network it dials the address the system gave for the site. Private or reserved addresses are always refused, and the site's TLS certificate is always checked. Private GitHub repositories load through your GitHub connection on a computer without writing to the device cache.

## Change its size, or make it a link again

On a computer, move the pointer over a card for its menu (open, copy link, switch back to a link, renew, or width controls) or drag a side handle to resize it; width is saved in the link text (such as `[Field guide|440](https://example.org/)`). On a phone or tablet, press and hold a card or tap its menu button to change width or switch back to a link.

## Choose how cards look

Open Settings under **Writing and export** to toggle **Paste links as cards** and **Fetch link cards online**, or open **Advanced settings** for **Where link cards appear**, **Link card density**, **Default link card width**, **Link card media max height**, **Link card alignment**, **Link card color scheme**, **Link card date format**, and the eight checks under **What cards of X posts show**. Press **Customize card look** in **Link cards kept on this device** to adjust all appearance options beside a live sample card and clear the local cache.

## When a card stays empty

Fresh vaults start with **Fetch link cards online** off, so background fetches wait until you turn it on. A pasted address becomes a link card without a network request; an uncached card waits for your press before it loads, on a computer too. On a phone or tablet, each uncached card and picture waits for your tap. Private network addresses and unsafe redirects are refused on purpose. Run **Renew the link cards of this note** to retry, or open **Find in settings** and search **Link cards don't appear** to check whether the feature is off, cards are hidden, the device is offline, the note is archived, the link is not alone on its line, or the site refused the request.

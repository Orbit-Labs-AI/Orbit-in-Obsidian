# Show links as cards

English | [简体中文](cards.zh-CN.md)

Paste an address on an empty line for a preview card, or within a sentence for a short link. Switch formats on the toolbar. Both use ordinary Markdown. Pasting alone makes no network request.

## Make a card

Place the cursor on a standalone link and run **Turn a link into a card or back**. A bare X post address becomes a card automatically. **Turn named links into cards** applies only to named links to X posts. For other sites, use the link title `"card"`, as in `[Field guide](https://example.org/guide "card")`.

Use `"nocard"` instead for a plain link. Links in code, math, Markdown comments and properties also stay plain.

## Which links can be cards

Use a public `https` address without a custom port or login details. GitHub cards cover repositories, issues, pull requests and commits. Private repositories use your GitHub connection on a computer, without a disk cache.

An X card can show the post, up to four uncropped photos, inline video, quoted posts, link previews, articles, community notes and activity counts.

When a card loads, the site sees your network address (IP). On a computer, Orbit first asks Cloudflare whether the address is public, or AliDNS if Cloudflare doesn’t answer. These services see the domain, not the page or your note. Orbit refuses private, reserved and local addresses, unsafe redirects and invalid certificates. Behind a proxy it connects by name; in a TUN network with fake IP addresses it uses the address that the system gives for that name.

Phones and tablets can’t check addresses and redirects in advance. Tap each uncached card or picture to load it, even with online fetching enabled.

## Change its size, or make it a link again

Point at a card on a computer, or press and hold it or tap its menu on a phone or tablet. You can open or copy the link, refresh the card, change its width or switch back to a link. With edit access, you can also drag a side handle on a computer. The link text stores the width of that card, as in `[Field guide|440](https://example.org/ "card")`.

## Choose how cards look

In **Writing and export**, set **Paste links as cards** and **Fetch link cards online**. Open **Advanced settings**:

- Under **Link card appearance**, choose placement, density, default width (320 to 800 px), maximum media height, alignment, colors and date format. **Content of X post cards** has eight switches. Default width, maximum media height, color scheme and online fetching apply only to this device.
- Under **Link card loading and cache**, choose **Open** beside **How link cards look** to preview changes. Once cards are cached, **Clear** appears beside **Link cards kept on this device**.

## When a card stays empty

Online fetching starts off, so press an uncached card to load it. Once fetching is on, a computer loads cards by itself as you scroll near them. If a card takes too long, choose **Retry**.

Check your connection. Search [settings](settings.md#say-what-is-wrong-or-find-a-setting) for **Link cards don't appear** to check display and loading options, link placement and site refusals. Archived notes hide cards by default. Run **Renew the link cards of this note** to try again. On a phone or tablet this only marks cards for renewal; tap each to refresh it.

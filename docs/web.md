# Web app

Today, tasks, notes and a calendar, on the same data your AI clients use. It runs on the Mac that holds the database.

    pnpm luma:install            # build it and keep it running on http://127.0.0.1:3120
    pnpm luma:share              # your tailnet: https://<this-mac>.<tailnet>.ts.net:8447
    pnpm luma:token web laptop   # one link that signs one browser in
    pnpm luma:token revoke laptop

Run `pnpm luma:setup` and then `pnpm luma:install` again after pulling changes. Make one token per browser so you can cancel them one at a time.

## Adding tasks

The add box reads dates, times, repeats, priority and project from what you type, and shows what it understood before you save:

    Pay rent friday 9am every month #Home !high

`#Project` must start with a letter. Priority is `!1` to `!3`, or `!urgent`, `!high`, `!medium`. A bare time such as 15:30 needs "at" or a date next to it. Everything else stays in the title.

## Notes

- **Folders** nest with a slash, such as `Home/Garden`. Pick one in the list to rename or move it with everything inside. The line under a note changes its folder and tags.
- **Links:** type `[[` while editing to link another note. A note lists what links to it.
- **Pictures and files:** paste, drop or use the paperclip, up to 20 MB each. Pictures show in the note and other files download. HEIC pictures only show in Safari. Removing one from a note does not delete it from the database.
- **Diary** opens today's page in the `Diary` folder, and makes it the first time.
- **Trash** keeps deleted notes until you restore them.

## Apple Calendar

Settings, or Apple Calendar on the calendar page, makes a private link.

- **Mac:** in Calendar, choose File > New Calendar Subscription and paste the link. For Location pick **On My Mac**.
- **iPhone:** open Luma on the phone with Tailscale on and use the link there. Or Settings > Apps > Calendar > Calendar Accounts > Add Account > Other > Add Subscribed Calendar.

Do not store the subscription in iCloud: Apple's servers would fetch it, and they are not on your tailnet. Add it on each device instead.

The feed is read-only. Apple Calendar decides how often to refresh, so a change can take a while to show up. One-off events older than a year or more than 18 months away are left out. The link is the only key to the feed: anyone who has it and can reach your tailnet can read it. Only its hash is stored, so it is shown once; delete it in Settings to cut off access.

## How it signs in

The browser keeps the device token in a cookie that page scripts cannot read. The Next.js server passes it to the backend's `/app` endpoint, which checks it, allows a fixed list of functions, and signs the owner identity that Convex verifies on each call. Requests from other websites are refused. The page checks for changes every three seconds; there is no offline mode. Note text that could not be saved stays in that browser's local storage and is sent again until it gets through, even after signing in again.

The cookie holds the token itself, and cookies are shared between ports on one host name. So another web app you run on the same Mac, or serve on another port of the same Tailscale name, receives it too. Only run apps there that you trust with your Luma data.

Without `LUMA_SITE_URL` (as on the Vercel deployment) every page says setup is unavailable and holds no data.

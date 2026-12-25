# Channel dashboard

Subscribers, views and likes across your YouTube channels, with gains for today, yesterday, 7 days, 28 days, or since you added them.

## Put it online

### 1. Get a YouTube API key (free)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Go to **APIs & Services > Library**, find **YouTube Data API v3** and click **Enable**.
3. Go to **APIs & Services > Credentials > Create credentials > API key**.
4. Edit the key. Under **API restrictions**, allow only **YouTube Data API v3**. Leave application restrictions at **None**, because Vercel's addresses change.

### 2. Create the Vercel project

In PowerShell, from this folder:

```powershell
npx vercel
```

Sign in when asked and accept the suggested settings. The first deployment opens on a page saying no password is set. That is expected.

### 3. Connect the database

In your project on vercel.com, open **Storage**, create an **Upstash Redis** database (the free plan is enough), and connect it to this project for **Production**. Vercel adds its keys for you.

### 4. Add three settings

In **Settings > Environment Variables**, add these for **Production**:

| Name | Value |
|---|---|
| `YOUTUBE_API_KEY` | The key from step 1 |
| `DASHBOARD_PASSWORD` | A long password you'll use to sign in |
| `CRON_SECRET` | A long random string, letters and numbers only |

### 5. Deploy

```powershell
npx vercel --prod
```

Open the address it prints, sign in, and add your channels.

## Post to Instagram automatically

Queue a finished video file on the **Instagram** page. When you publish that video on YouTube, the dashboard finds the matching file and posts it as a Reel, with the YouTube title and description as the caption. Your computer can be off once the file is queued.

### 1. Prepare Instagram

Each account must be **public** and a **professional** account (Business or Creator). In the Instagram app, look for the account type setting in **Settings**.

### 2. Create a Meta app

You need one app for all your accounts.

1. Open [Meta's app dashboard](https://developers.facebook.com/apps/), register as a developer if asked, and click **Create App**. Choose **Manage messaging & content on Instagram** if you're asked for a use case. In an app that already exists, find the **Instagram** product instead.
2. Open **API setup with Unified login** and connect a business portfolio with **+ Business portfolio**. If you have none, create one there or at [business.facebook.com](https://business.facebook.com/). It's free. The remaining steps appear once it's connected.
3. Under **Configure your app**, click **Create new configuration**. Check that the permissions include `instagram_basic` and `instagram_content_publish`, and that the token expiration is **Never**. Then click **Use this configuration**. If it asks for a redirect URL, enter your dashboard's address.
4. Under **Generate access tokens**, click **Add account** and invite each Instagram account as an **Instagram Tester**. Accept each invite on instagram.com under **Settings > Website permissions > Apps and websites > Tester invites**.
5. Click **Generate token**, pick your business portfolio and the Instagram account, and copy the token. Meta shows it only once.

Meta renames these menus from time to time, so labels may differ a little. You don't need App Review for accounts you own.

If the dashboard later says a key has no Instagram account, edit the configuration to add the `business_management` permission and generate the token again.

An older app may still offer **API setup with Instagram login**. Its tokens work too. Tokens from **API setup with Facebook login** haven't been tried with this dashboard.

### 3. Add file storage

1. In your project on vercel.com, open **Storage** and create a **Blob** store. Choose **Public** access, because Instagram downloads the file from its address. You can't change this later.
2. Connect it to this project for **Production**, and tick **Add a read-write token env var to this connection**.

Each file gets a long random address, and is deleted once it's posted.

### 4. Add the tokens

In **Settings > Environment Variables**, add this for **Production**:

| Name | Value |
|---|---|
| `INSTAGRAM_TOKENS` | The token from step 2. For several accounts, separate the tokens with commas |

Tokens work like passwords. Paste them only into Vercel. You add each one once: Unified login tokens set to never expire don't need renewing, and the dashboard renews Instagram login tokens for you.

### 5. Redeploy and connect

1. In Vercel, open **Deployments**, and choose **Redeploy** on the latest one so it picks up the new settings.
2. On the dashboard, open **Instagram** and choose which account each channel posts to.
3. Queue a file, then publish that video on YouTube.

**Check the first Reel in a private browser window, signed out.** Meta says test posts from an unpublished app can be hidden from everyone without a role on it, and doesn't say whether this includes Reels. If yours is hidden, the app has to be published in Meta's dashboard, which can require verifying a business.

### What it does and doesn't do

- **Matching:** the file must have the same length as the YouTube video, give or take a second. If none or several fit, nothing is posted and the page asks you to choose.
- **Videos of similar length:** if you queue only one of two videos with nearly equal lengths, the wrong one could match. Fill in **YouTube title** when you add the file and the title has to match too.
- **Timing:** usually within a few minutes of YouTube's notice. If a notice doesn't arrive, opening the Instagram page checks for new videos, and so does the daily save. The same goes for a post Instagram is still preparing after about 4 minutes: it finishes at the next check.
- **What counts:** public videos published after you connected the account. Scheduled videos count once they go public. Unlisted, private and live videos don't.
- **File rules:** MP4 or MOV, 3 seconds to 15 minutes, up to 300 MB. Up to 900 MB can wait at once, because Vercel's free storage is 1 GB.
- **Old files:** a file that is never matched is deleted after 60 days.

## Run it on this computer

```powershell
npm run dev
```

Then open http://localhost:3210. Without an API key it shows sample data. For real numbers, copy `.env.example` to `.env.local` and fill in `YOUTUBE_API_KEY`. Channels added locally stay on this computer.

## How the numbers work

- **Live:** subscribers refresh every minute while the page is open. Views, likes and videos refresh at least every 10 minutes.
- **YouTube's own delay:** these are the public counts, which can trail YouTube Studio.
- **Views:** YouTube's channel total or the sum of your public videos' views, whichever is higher. The channel total can stay at 0 on a new channel after its videos start getting views.
- **Subscribers:** exact below 1,000. Above that YouTube rounds down to three digits, so 1,234 shows as 1,230 and gains move in steps.
- **Gains:** counted from when you add a channel. YouTube doesn't publish earlier history.
- **Likes:** added up from each public video, up to 1,000 videos per channel. Deleting a video or making it private lowers the total.
- **Daily save:** runs between 23:00 and midnight, Vietnam time. To use another timezone, set `DASHBOARD_TIMEZONE` and change the UTC hour in `vercel.json`.
- **Removing a channel** keeps its history, so adding it back picks up where it left off.

## YouTube's storage rule

[YouTube's developer policies](https://developers.google.com/youtube/terms/developer-policies) say public counts fetched with an API key may be stored for up to 30 days, then must be deleted or refreshed. They also limit combining numbers from channels with different owners.

This dashboard keeps daily counts for longer than that, which is what **Since added** uses. Today, Yesterday, 7 days and 28 days fit within the limit. Add only channels you own, because the totals combine every channel on the page.

## Checks

```powershell
npm test
```

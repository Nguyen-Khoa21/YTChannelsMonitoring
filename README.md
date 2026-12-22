# Channel dashboard

Subscribers, views and likes across your YouTube channels, with gains for today, 7 days, 28 days, or since you added them.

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

This dashboard keeps daily counts for longer than that, which is what **Since added** uses. Today, 7 days and 28 days fit within the limit. Add only channels you own, because the totals combine every channel on the page.

## Checks

```powershell
npm test
```

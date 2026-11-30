# Govt Job Tracker

A simple two-page site for tracking Indian government job notifications.

- **All jobs**: open forms with start/end dates, exam date, exam stages, salary, eligibility and work description. Tick **Mark as filled** or hide with **Not for me**. Set your date of birth and qualification under *My details* to hide jobs you can't apply for.
- **Maybe**: jobs you're unsure about (tap the bookmark). Each one shows an eligibility and deadline checklist, selection rounds, exam pattern, vacancies, fee, important dates, documents, how to apply, links to the notification PDF, and your own notes.
- **My forms**: only the forms you filled, with an exam countdown and a timeline (form → admit card → exam → result), nearest exam first, with syllabus, study material and updates (admit card, result, exam date news).

Ticks, removals and your details are saved in your own browser, so each friend has their own list.

## Use it on your computer

```
npm run start      # fetches fresh news, then opens the page
```

Or just double-click `index.html`. Run `npm run fetch` any time to refresh news (needs Node 18+, no installs).

## Where the data comes from

| File | What | Updated by |
|---|---|---|
| `data/jobs.js` | The job list with dates, salary, eligibility, syllabus, notes | You, by hand (copy a block, edit it) |
| `data/details/*.json` | Long sections for each job (rounds, exam pattern, fee, dates…), loaded by the Maybe page | `npm run fetch` (automatic) |
| `data/feed.js` | Auto-added jobs, headlines and per-exam updates | `npm run fetch` (automatic, every 6 hours on GitHub) |

Most auto-added jobs come from FreeJobAlert's full list of open notifications (about 1,500+ at a time). The script opens each job's page once to read salary, age limit, qualification, fee and selection process, and remembers the result, so later runs only read new jobs (up to 400 per run; set `DETAIL_LIMIT` to change).

`npm run fetch` also reads about 38 news sources for jobs not on that list: RSS feeds from FreeJobAlert, GovtJobsAlert, RojgarResult, IndGovtJobs, Jobriya and Times of India; Google News searches restricted to SarkariResult, SarkariExam, Adda247, Jagran Josh, Testbook, CareerPower, NDTV, StudyIQ, Majhi Naukri, Careers360, Bankersadda, Hindustan Times, Indian Express, News18 and PW; and topic searches (railway, bank, SSC/UPSC, state PSC, police, defence, teaching, health, PSU, apprentice, high court). Edit `SITE_FEEDS`, `GOOGLE_SITES` or `TOPIC_QUERIES` in `scripts/fetch-news.mjs` to change them.

New notifications also become **Auto-added** job cards (dashed border). The fetch script reads the organisation, number of posts and any dates mentioned in the headline. Salary, eligibility and syllabus say "Not added yet". To give a job full details, add it to `data/jobs.js` with a `newsQuery`; the auto-added card for it then stops appearing. Auto-added cards drop off after their last date passes, or after 30 days without news. If you marked one as filled, your browser keeps a copy on *My forms*.

Always confirm dates on the official site, because news sites sometimes disagree.

## Share with friends (free)

1. Put this folder in a GitHub repository and turn on **GitHub Pages** (Settings → Pages → deploy from `main`).
2. Share the Pages link. On a phone, use "Add to Home Screen" to make it look like an app.
3. `.github/workflows/update-news.yml` refreshes the news every 6 hours by itself. You only edit `data/jobs.js` when you want to add a job.

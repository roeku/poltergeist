# Formats inbox
Drop one Markdown file per format here, then import them into a workspace:

```
node scripts/import-formats.mjs --workspace <workspace id> --dry-run     # check the files first
node scripts/import-formats.mjs --workspace <workspace id>               # import
```
Find the workspace id on the Studio's Workspace page. Importing a file whose `name` matches an existing format replaces it. Built-in formats are never changed. Set `DATABASE_URL` to import into the live database (the owner does that, from a checkout with the Neon connection string).

A file looks like this:

```
---
name: Podcast over gameplay
aspect: 9:16          # 9:16, 16:9 or 1:1
min_length: 20        # seconds
max_length: 60
captions: true
template: split_screen   # optional; split_screen is the only template today
---
# Instructions for the agent, in Markdown.
```
Without front matter the file name is the format name and the whole file is the instructions. Files are limited to 30 KB.

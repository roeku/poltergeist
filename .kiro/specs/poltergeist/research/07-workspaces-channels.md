# 07: Workspaces, channels, formats and the library (proposal for Requirement 28)

Status: proposal, 2026-11-24. Nothing here is built. Decisions marked **(confirm)** need the owner.

## What the owner described

- Scale: 10+ TikTok accounts, 10+ YouTube channels, 5+ X accounts, 10+ Meta (Instagram and Facebook) accounts.
- Content: explainers, murder mysteries, lo-fi and other music playlists, gameplay footage from the owner's games, podcast clips, and more.
- Channels differ in how videos are made:
  - some mix existing clips into new videos (compilations);
  - some get finished videos that only need publishing;
  - some get videos made from scratch with the tool.
- The owner has skills and notes for making these kinds of video.
- Several people may sign in to the same account, and teams share information.
- One source video can be used on several channels.
- No dashboard.

## What changes in the current design

| Today | Proposed |
| --- | --- |
| Data belongs to a user (`data/users/<id>/`, chats by `user_id`) | Data belongs to a **workspace** that several users can join (`data/workspaces/<id>/`). A user can belong to several workspaces. |
| One connected account per platform | Many **accounts** per platform per workspace |
| Platforms: YouTube, X | YouTube, X, TikTok, Instagram, Facebook Pages |
| A chat has no home | Every séance belongs to a **channel** |
| A video exists only inside the chat that ingested it | Videos, music, footage and renders live in a workspace **library** and can be used in any séance |
| One kind of output: a 9:16 clip from a long video | **Formats** with their own instructions, templates and output shapes (9:16 short, 16:9 long-form, 1:1) |
| Preferences per user | Style and preferences per channel, plus per-user notes |

The isolation rule changes from "each user's data is separate" to "each workspace's data is separate; its members share it, within their role." **(confirm)**

## Concepts

- **Workspace.** A team. It has members with a role:
  - owner: everything, including members and accounts;
  - editor: make and edit content, draft posts;
  - publisher: also approve and publish;
  - viewer: read only.

  **(confirm the roles, in particular whether approving needs its own role.)** The approval rule stays: a human click on the draft card, now by a member allowed to approve.
- **Account.** One connected platform identity: a YouTube channel, X account, TikTok account, Instagram professional account or Facebook Page. Tokens are stored encrypted per workspace on the server host, as today.
- **Channel.** A named brand or purpose inside the workspace, for example "Lo-fi Nights" or "Case Files". It has:
  - one or more accounts across platforms;
  - a purpose (compilation, ready-to-publish or made from scratch);
  - the formats it uses;
  - its style guide (tone, captions, hashtags, banned words);
  - default output shapes;
  - its own memory.

  A channel is what you pick when you start a séance. **(confirm: is a channel a brand spread over several platforms, or exactly one account?)**
- **Format.** A kind of video: "podcast clips", "explainer", "murder mystery", "lo-fi playlist", "gameplay highlights", "compilation". It has:
  - a skill: your instructions, served to the agent as an eve dynamic skill for the workspace;
  - an optional HyperFrames template;
  - an output shape (aspect ratio, length range, captions on or off);
  - the platform limits that apply.

  Formats are where your existing skills go. Formats belong to the workspace and are attached to channels.
- **Library.** Every source and output in the workspace: uploads, music, gameplay recordings, images, generated media and renders. Each item records:
  - its tags;
  - which channels used it;
  - where it came from: a render records its source, spec and format.

  Séances reference library items instead of owning files.
- **Project / séance.** A chat, in one channel, usually with one format. It produces **deliverables** (rendered videos). A deliverable can become several **drafts**, one per target account, each checked against that platform's rules and approved on its own card.

## Navigation without a dashboard

- **Sidebar:** a workspace switcher at the top, then channels, each expanding to its séances. "New séance" asks for the channel (and offers the channel's formats as starters).
- **Library:** a panel or page with search and tags. You attach items to the chat from there, or the agent finds them ("use last week's gameplay of Level 3").
- **Channel settings page:** accounts, formats, style guide and members' access.
- **Asking the agent:** questions like "what's drafted for Case Files and not approved yet?" are answered by the agent with cards, not by a dashboard.

## Effect on the plan

- Phase 9's Clip_Spec becomes a general **video spec** (tracks, sources from the library, output shape), because lo-fi playlists, compilations and from-scratch explainers are not clips cut from one source. HyperFrames suits this. The clip editors still apply, as editors of one kind of spec.
- New work, before Phase 9, because everything later depends on it:
  - workspaces, members and roles;
  - channels and accounts;
  - the library;
  - formats as dynamic skills;
  - moving server data to per-workspace folders.
- New publishers, behind the existing `Publisher` interface: TikTok (Content Posting API) and Meta (Instagram Reels, Facebook Page Reels).
- Platform onboarding needs time, so the owner should start it now:
  - **TikTok:** register an app, add the Content Posting API with Direct Post, request `video.publish`. Posts stay private until TikTok audits the app. Pulling the video from a URL needs a verified domain.
  - **Meta:** a Meta app with Instagram publishing permissions approved (`instagram_business_content_publish`, or `instagram_content_publish` with Facebook Login). The accounts must be Instagram professional accounts linked to Pages; some Pages first need Page Publishing Authorization. The video must be at a public URL when publishing. The limit is 100 API posts per account per 24 hours.
- Scale: 35+ accounts posting regularly suggests scheduling (a publish time on an approved draft) and a per-account queue. **(confirm whether scheduling is wanted now or later)**

## Open questions for the owner

1. Is a channel a brand that spans several platforms (for example YouTube + TikTok + Instagram), or exactly one account?
2. Roles: is owner, editor, publisher, viewer right? Who may approve a post?
3. Scheduling: now, or after manual publishing works for all platforms?
4. Your skills and notes for each format: a folder of Markdown files is enough to start; each becomes a format.
5. Do the four Meta accounts mean Instagram, Facebook, or both?

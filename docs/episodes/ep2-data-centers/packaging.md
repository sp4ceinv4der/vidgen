# Deliverable 7: YouTube packaging

## Learning from the analytics (small samples, not conclusions)
- Suggested: 709 impressions, 1.4% CTR. The previous packaging probably asked a viewer who did not know the subject to care about it. We want a stranger to understand the video in under two seconds.
- Search and channel pages watch longer (6:45, 8:54 on very few views). We keep the plain subject words in the title tail and description, but we do not write for SEO.
- Direct/unknown: not used.
- **Title collision:** Episode 1 is "The Sky Is Empty: Where the Internet Really Lives". The brief's working title repeats its promise. Keep the *question* as the opening line and the chapter list heading, not as the title.

## Three title and thumbnail concepts

### 1. "There Is No Cloud" (contrarian) **recommended**
- Title: **There Is No Cloud: The Buildings Running Your Internet**
- Thumbnail: one image, a cartoon-simple white cloud icon cracked open, with a grey windowless building and glowing racks inside. Words: NO CLOUD (2 words). Sky blue to dark contrast.
- Why: the claim is a contradiction anyone can read; no prior knowledge needed; the chapter titles pay it off. The title tail carries "buildings" and "internet" for search.
- Risk: "cloud" imagery is generic; make the crack and the building the dominant shapes, no server-room stock look.

### 2. "The Internet Has a Heat Problem" (mystery / engineering)
- Title: **The Internet's Biggest Problem Is Heat**
- Thumbnail: a rack of servers with a visible heat haze, a thermometer icon in red. Words: 40°C.
- Why: the heat chapter is the strongest engineering story; "40°C" is a hard fact from the hook.
- Risk: viewers may think of overheating phones, not data centers; add the building silhouette.

### 3. "Where Your Files Actually Are" (curiosity / personal)
- Title: **Where Your Photos Actually Live (It's Not the Cloud)**
- Thumbnail: a small human silhouette at the foot of an endless aisle of racks, a single word: HERE.
- Why: personal, instantly understood. Scale contrast.
- Risk: close to many existing explainers. Needs the contrast and a real facility to avoid the "generic AI server room" look.

**Not recommended:** any title with a figure that we could not verify (e.g. "X% of the internet in one county").

**Thumbnail rules** (from `docs/DESIGN_SYSTEM.md`): one dominant element, 2 to 5 words, readable small. Do not generate final art yet: `thumbnail-art` is paid and the owner approves each image. Test at 168x94 px next to unrelated videos.

## Description direction
1. First two lines (visible in search): "Where does the internet actually live? Follow one click from your phone into the data centers that store, process and power the cloud, and see why heat is their biggest enemy."
2. Chapters from the render (the app writes them from the produced video).
3. Sources: the app composes the list from the approved script.
4. AI disclosure (required by `docs/MEDIA.md`): generated clips, synthetic narration, credits for CC BY photos.
5. No keyword list. Words that appear naturally: data center, cloud computing, servers, internet infrastructure, AI computing.

## Playlist and end-screen strategy
- Playlist: Internet Evolving, position 2.
- Pinned comment: a question the video asked ("Which building in your life would you want to see inside?") plus a correction note if a figure changes.
- End screen (last 20 s of the closing card): link to Episode 1 ("how the data gets there") and the playlist. When Episode 3 exists, replace the first link.
- Shorts to cut: the London heat incident (30 s), the "70% myth" (30 s), the 16x rack (20 s).
- The finale poses "who decides what you see?" so that Episode 3 can be announced without changing this video.

# Deliverables 3 and 4: Story architecture and opening concepts

## Central question and promise
**Where does the internet actually live, and what does it cost to keep it there?** Answer: in three physical layers (cables, buildings, power) and the weakest link is not the machines but heat, shared instructions and electricity.

## Retention logic (what the analytics changed)
- Episode 1 averaged 4:04. The first minute must pay off a *picture* (a hot city, a failing building), not an explanation.
- Each chapter ends on a question the next chapter answers; no fake cliffhangers.
- A real incident appears about every 3 to 4 minutes: London heat (0:00), Virginia myth (2:40), SAGE (3:30), OVH fire (11:30), Facebook / S3 / AWS (13:00 to 14:00), Abilene (16:00).
- The three-minute mark is a surprise (the 70% myth debunked), not a recap.
- No chapter exceeds 3 minutes. The AI chapter is last on purpose: viewers who stay for heat and failure are ready for scale.

## Chapter structure (changes from the brief in bold)
| # | Chapter | Time | Question answered | New thing | Reason to continue |
|---|---|---|---|---|---|
| 1 | The Cloud Overheated | 0:00 | What is the question? | London, 40 °C, cooling fails | Where are these buildings, what is in them? |
| 2 | Follow a Click | 1:21 | How does a request reach a building? | Three jobs: move, store, process; the Virginia myth | Why there? Where did they come from? |
| 3 | Before the Cloud | 3:21 | Why do these buildings exist? | SAGE had power, cooling and backup in 1950s | What is inside one today? |
| 4 | Inside the Machine | 5:32 | What do they actually hold? | Racks, GPUs, "something is always breaking" | What breaks all copies at once? |
| 5 | The War Against Heat | 7:30 | Why is heat the hard problem? | PUE, 16x rack density, redundancy fails together | What is the "cloud" then? |
| 6 | The Cloud Is Not a Cloud | 10:22 | What does "cloud" mean, and why does it fail? | Regions, three real outages | How fast is demand growing? |
| 7 | The Internet's Growing Appetite | 12:53 | How much energy? Where do they go? | 58 to 176 TWh; buildings move toward power | What changed lately? |
| 8 | The AI Infrastructure Race | 14:25 | Why is AI different? | +17% in 2025, training vs inference, Abilene | Where does it end? |
| 9 | The Physical Internet | 17:04 | So, where does it live? | Three layers; London again | Who decides what you find? |

**Changes from the brief:** the history chapter (3) comes *before* "inside" as asked, but the hook starts with an incident, not with history; chapters 6 (cloud) and failures were merged so outages are evidence for the cloud explanation instead of a separate list; chapters 7 and 8 are shorter than in the brief because the research did not support padding them.

## Turning points and reveals
1. 0:30 Redundant cooling failed together (the contradiction of a "virtual" cloud).
2. 2:40 The famous Virginia statistic is wrong, but the geography is real.
3. 4:00 The 1950s machine already needed power, cooling and a backup.
4. 8:30 A rack of AI chips draws roughly 16 times a typical rack (vendor spec vs survey average).
5. 11:00 The big cloud outages were failures of instructions, not buildings.
6. 15:00 The newest buildings go where electricity is, not where networks are.

## Conclusion and bridge
"Cables carry it. Buildings hold it and think for it. Power plants feed it." Back to the London thermometer. Last line is a question, not a teaser: with this much stored, who decides what you see? (Playlist Episodes 3 and 4.)

## Reconciling Episode 1
Episode 1's last line: "the sky is empty, the internet lives below." This episode never contradicts it: the finale gives the cable layer its role ("they carry it") and names it as one of three layers.

---

# Deliverable 4: Opening concepts (first 30 seconds)

Scored 1 to 5.

| | A. The outage | B. The photo | C. The overheated cloud |
|---|---|---|---|
| Immediate curiosity | 4 | 3 | **5** |
| Clarity to a stranger | 3 (DNS is abstract) | 5 | **5** |
| Visual potential | 3 | 3 | **5** (thermometer, grey building, heat haze) |
| Emotional impact | 4 | 3 | **4** |
| Reaches the central question fast | 3 | 4 | **5** |
| Total | 17 | 18 | **24** |

**A. The outage.** "At 11:48 on a Sunday night, an empty record in an address book took down half the apps you use, for fourteen hours." Strong stakes, but the cause is abstract and it starts with software, which works against the "physical" promise.

**B. The photo.** "Take the last photo you took. Where is it right now?" Relatable and clear, but it is the most common explainer opening on YouTube, and it does not contain a surprise.

**C. The overheated cloud (chosen).** "On the nineteenth of July 2022, London reached about 40 degrees. And somewhere in the city, the cloud overheated." It contradicts the idea that the cloud is weightless, it is a true, checkable incident, and it gives the visual track a contrast (a street thermometer, then an anonymous building). It uses the viewer's own words ("the cloud") so no prior knowledge of data centers or cables is needed, which is what Suggested viewers need.

Risk for C: the incident was partial (some customers, one afternoon). The script says so explicitly, so the claim remains accurate.

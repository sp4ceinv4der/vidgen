# Deliverables 1 and 2: Inspection report and research dossier

Researched and written 2026-12-11. Project: **There Is No Cloud** (working title from the brief: *Where Does the Internet Actually Live?*), id `f144619f-029a-452a-ad29-650aff9639a5`.

## Deliverable 1: Software inspection

Nothing in `src/`, `web/`, `config/` or `tests/` was changed. Added: `docs/episodes/ep2-data-centers/` and `scripts/import-script.ts` (a small importer).

**Pipeline** (`CLAUDE.md`, `docs/`): topic, research, outline, script, human approval, scene planning, assets, TTS, timeline, render, FFmpeg composition, QC, human final approval. Each stage resumes after interruption; scenes render in parallel; chunks join without re-encoding (`docs/RENDERING.md`).

**Formats.** Two entry points:
1. Interface/theme route: a `script.generate` job writes chapters of paragraphs plus *facts* (statement, kind, source, quote), saved as `script_versions` and `script_chapters`. The owner edits, fact-checks and approves; then `scenes.plan` groups sentences into scenes and chooses a template or footage.
2. File route: `content/*.json` with scenes (`id`, `narration[]`, `visual` with a template and `cue` indices) rendered by `npm run cli -- produce <file>`. The interface cannot import this file format (`docs/UI.md`: importing script files is not done).

**Decision:** the scenario was loaded through route 1 (draft v1 of a new project), because that is the route with approval, fact-check, stock search and Grok clip suggestion built in. The planner will choose visuals; `scene-breakdown.md` is the brief for review and for editing its choices.

**Visual capabilities.** Templates (from `src/render/templates.ts`): title, photo, map, timeline, bars, compare, line, race, network, globe, search, portrait, place, artifact, unfold, counter, section, kinetic, statement, outro, plus `clip` for footage. **The planner only fills title, map, timeline, bars, statement, kinetic** (`src/planning/visuals.ts`); line, globe, place, artifact, unfold, search, network, race, portrait are only in script files or the editor. So the richer templates in the scene plan need manual placement in the Editor tab or a file-based script.
Maps: d3-geo globe with 50 m coastlines; routes need a visual check at narrow straits.

**Assets.** Outside pictures and footage enter only through `src/media/` with a known licence; generated ones need approval; no on-screen labels, the video description must disclose them (`docs/MEDIA.md`). Stock: Pexels, Pixabay, Wikimedia Commons. Images already in `content/images/web/`: ENIAC 1946, ARPANET map 1977, IMP, IBM PC, Berners-Lee, Earth at night. No data-center, SAGE or CERN images exist yet.

**Narration.** Local Kokoro (free) or Grok TTS (paid, $15 per million characters in `config/pricing.json`; about 17,000 characters here, roughly $0.25). Scene length is measured from the audio. Known limits: no pronunciation override ("Equinix", "Loudoun", "Telxius", "Ashburn" need a listen), no sound effects, no burned-in subtitles.

**Render.** Default 1080p30. Your 1440p path is slower (animation time limit about 16 s per frame at 1440p). Changing `src/render/page.ts` or `renderer.ts` re-renders every cached animation, so avoid touching them before this render.

**Constraints that shaped the plan.**
- Footage shots are clamped to 4-10 s, so footage scenes are many short shots.
- Paid Grok video only when named: the brief names it. Every clip is reserved against the project budget first; none is retried automatically. **No video budget cap is set on this project**; set one before generating.
- Facts need retrieved source text for the app's fact check. This session had only search-result summaries, so facts were imported with an empty quote. All chapters will show as *not fact-checked* until the sources are fetched (run the research step or add the pages).
- Docs state the Claude research/planning path has "not been run for real" end to end. Treat planning output as untested.
- `DEVELOPMENT_STATE.md` says FFmpeg-dependent steps were not run on macOS; this is an Intel Mac. Run a 3-minute test render first.

**Continuity: what Episode 1 actually contains** (read from the stored script, approved v2 "The Sky Is Empty: Where the Internet Really Lives", 1,612 words): Tonga, January 2022 (one cable, Hunga eruption); 1850 Channel cable, 1858 Valentia to Newfoundland cable, 1866 Great Eastern; WDM in the mid-1990s; Krakatau 1883, Tohoku 2011, Baltic anchors 2023-2025; chokepoints (Gulf of Oman 1860s, Red Sea 1859, Iran statements, Taiwan 32 failures in 2025 as stated there); UNCLOS; RAND on Taiwan. Its thesis line: "the sky is empty, the internet lives below." It also used a title nearly identical to our working title.

Continuity note for this episode:
1. *Relation:* cables are the roads, these buildings are where the roads end. The episode names cables once (ch.2) and returns to them in the finale; it works without Episode 1.
2. *Recap needed:* one sentence (cables carry nearly all intercontinental traffic).
3. *New ground:* history of computing buildings, inside a data center, power and heat, how the cloud works, AI build-out.
4. *Left for later:* browsers, search, social media, AI models themselves, chips manufacturing, geopolitics of data.
5. *Handed forward:* "who decides which of those billions of pages you see?" (Episode 3/4 of the playlist).
6. *Avoid repeating:* Tonga, 1858, anchors. Do not repeat "the internet lives below"; the new line must reconcile it ("cables carry, buildings hold").

**Gaps in the brief:**
- *Title collision:* "Where does the internet actually live?" is almost the subtitle of Episode 1, and Episode 1 answered "under the sea". Two videos with the same promise will compete in Suggested and confuse viewers. The new episode is packaged as **There Is No Cloud** (see `packaging.md`).
- Tonga/Taiwan details in Episode 1 include 2026 items I did not verify.

## Deliverable 2: Research dossier

**Method and honesty note.** Findings come from web search results (summaries of pages), not from full page fetches. Official pages are named for each item, but quotes were not copied. Every item is therefore *confirmed by search result, primary page to be opened before publishing*. Items I could not confirm are marked. The same facts, with ids, are stored in `script.json` and in the project.

| Id | Claim | Metric / period | Source | Status |
|---|---|---|---|---|
| F1 | London data-center cooling failure, 19 Jul 2022: Google (multiple redundant cooling systems failed at once; partial zone capacity loss; VM terminations) and Oracle UK South | Incident | Google incident report via [DCD](https://www.datacenterdynamics.com/en/news/googles-london-data-center-outage-during-heatwave-caused-by-simultaneous-failure-of-multiple-redundant-cooling-systems), [The Register](https://www.theregister.com/2022/08/01/google_london_outage_incident_report/), [Bloomberg](https://www.bloomberg.com/news/articles/2022-07-19/google-oracle-data-centers-knocked-offline-by-london-heat) | Confirmed; root cause of cooling failure not stated |
| F2 | UK record 40.2-40.3 °C that day | Air temperature | [The Register](https://www.theregister.com/2022/07/19/google_oracle_cloud/) | Confirmed, sources differ by 0.1; say "about 40" |
| F3 | Data centres 415 TWh in 2024, ~1.5% of global electricity; ~12%/yr growth in the previous five years | Annual electricity consumption (not peak power) | [IEA Energy and AI](https://www.iea.org/reports/energy-and-ai/energy-demand-from-ai), April 2025 | Estimate |
| F4 | +17% in 2025 vs +3% global demand; 485 TWh (2025); ~950 TWh by 2030, ~3% | Consumption; 2030 is a projection | [IEA news 2026](https://www.iea.org/news/data-centre-electricity-use-surged-in-2025-even-with-tightening-bottlenecks-driving-a-scramble-for-solutions) | Estimate/projection; note IEA's 2025 report said ~945 TWh |
| F5 | US data centers 58 TWh (2014) to 176 TWh (2023); wide projection range | Annual consumption | [Berkeley Lab, Dec 2024](https://eta-publications.lbl.gov/publications/2024-lbnl-data-center-energy-usage-report) | Confirmed. The 4.4% share and a 11.8%-by-2030 figure from the June 2026 update were NOT confirmed in my searches; not used |
| F6 | SAGE AN/FSQ-7: ~49,000 tubes, 250-275 tons, up to 3 MW, two computers (hot standby), industrial cooling | 1950s | [IBM history](https://www.ibm.com/history/sage), [Wikipedia](https://www.wikipedia.com/wiki/FSQ-7) | Confirmed; weights and floor space conflict, so the script says "more than 200 tons" |
| F7 | MAE-East 1992; Equinix first data center in Ashburn 1998 | History | [DCK](https://www.datacenterknowledge.com/networking/ashburn-s-fiber-fueled-data-center-boom), [Loudoun County](https://www.loudoun.gov/6408/Data-Centers-The-Loudoun-Story) | Secondary; dates differ in places |
| F8 | Exodus Chapter 11, late 2001 | History | [Wikipedia](https://en.wikipedia.org/wiki/Exodus_Communications) | Secondary |
| F9 | Google The Dalles opened 2006 (first owned and run); AWS launched 14 Mar 2006 with S3, EC2 later | History | [Google](https://blog.google/innovation-and-ai/infrastructure-and-cloud/global-network/the-dalles-data-center-20-years/), [AWS](https://aws.amazon.com/about-aws/our-origins/) | Confirmed |
| F10 | Google PUE 1.09 (2024, its own fleet); industry ~1.54 (Uptime 2025) | Ratio of total to IT energy | [Google](https://www.datacenters.google/efficiency), [Uptime](https://datacenter.uptimeinstitute.com/rs/711-RIA-145/images/2025.Annual.Survey.Report.pdf) | 1.09 confirmed; 1.54 from a secondary summary, verify in the PDF |
| F11 | Rack averages 7.5 kW (Uptime 2025) vs ~120 kW for Nvidia GB200 NVL72 | Power per rack | [Nvidia](https://blogs.nvidia.com/blog/blackwell-platform-water-efficiency-liquid-cooling/) | Vendor figure vs survey average: label as such |
| F12 | Facebook outage 4 Oct 2021, ~6 h; backbone maintenance command; DNS unreachable | Incident | [Meta engineering](https://engineering.fb.com/2021/10/05/networking-traffic/outage_details/), [Cloudflare](https://blog.cloudflare.com/october-2021-facebook-outage) | Confirmed; the engineering URL must be opened (my search returned it truncated); "internal tools affected" is reported by third parties |
| F13 | AWS US-EAST-1, 19-20 Oct 2025, ~14.5 h, DynamoDB DNS race condition | Incident | [AWS summary](https://aws.amazon.com/message/101925) | Confirmed |
| F14 | S3, 28 Feb 2017, mistyped command, US-EAST-1 | Incident | [AWS summary](https://aws.amazon.com/message/41926) | Confirmed |
| F15 | OVHcloud Strasbourg fire, 10 Mar 2021; UPS suspected, no official root cause found | Incident | [DCD](https://www.datacenterdynamics.com/en/news/ovh-fire-octave-klaba-says-ups-systems-were-ablaze) | Cause unconfirmed: script says "had not been confirmed" |
| F16 | 1,360 hyperscale data centers at end 2025, 580 US | Count, Synergy definition | [Synergy](https://www.srgresearch.com/articles/hyperscale-operators-to-account-for-67-of-all-data-center-capacity-by-2031) | Estimate; other counts ~1,000-1,300 |
| F17 | "70% of world traffic via Virginia" unsupported; ~23% of international capacity touches the US | Capacity, not traffic | [TeleGeography](https://blog.telegeography.com/does-70-of-the-worlds-internet-traffic-flow-through-virginia) | Disputed claim; debunk is attributed |
| F18 | MAREA and BRUSA land at Virginia Beach (Telxius), ~220-230 miles from Ashburn | Geography | [Data Center Frontier](https://www.datacenterfrontier.com/featured/article/11430309/cable-to-cloud-new-data-flows-raise-hopes-in-virginia-beach) | Confirmed by trade press |
| F19 | Five big tech firms' capex >$400B (2025), +75% projected 2026 | Capex | IEA news (F4) | Estimate |
| F20 | Abilene: 1.2 GW planned, eight buildings; operating share disputed (0.3 GW per Epoch, April 2026; ~200 MW per The Register, March 2026) | Capacity vs operating | [Epoch](https://epoch.ai/blog/openai-stargate-where-the-us-sites-stand), [Register](https://www.theregister.com/2026/03/27/microsoft_ai_crusoe/) | Disputed; check the latest before publishing |
| F21 | Inference likely larger than training in AI electricity; crossover forecast 2027-2029 | Share of AI demand | [Our World in Data](https://ourworldindata.org/how-much-energy-do-data-centers-and-artificial-intelligence-use), [McKinsey](https://www.mckinsey.com/featured-insights/week-in-charts/the-future-of-ai-workloads) | Estimate; not measured |
| F22 | UPS batteries bridge minutes; generators run for days | Design practice | [TechTarget](https://www.techtarget.com/searchdatacenter/tip/Data-center-backup-power-systems-standards-to-address-downtime) | Secondary |
| F23 | Cables carry nearly all intercontinental traffic | Share of traffic | Source used in Episode 1 ([DOI](https://doi.org/10.1007/s00445-025-01832-1)) | Re-verify the exact figure |
| F24 | Regions contain several availability zones, each one or more data centers | Design | [AWS docs](https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/availability-zones.html) | Not fetched: verify |
| F25 | First web server: a NeXT at CERN, 1990, handwritten "do not power down" label | History | [CERN](https://home.cern/science/computing/birth-web/short-history-web) | Not fetched: verify wording before showing the label |
| F26-27 | Redundancy vs common-mode failure; power becomes heat | Interpretation / physics | none needed | Interpretation, labelled in the script |
| F28 | Texas + Midwest: 33% of operational US hyperscale capacity, 53% of the new pipeline (end 2025) | Capacity | [Synergy](https://www.srgresearch.com/articles/focus-of-us-hyperscale-investment-shifts-dramatically-inland) | Estimate |
| F29 | AI servers ~95 TWh (2025), ~175 TWh (2026) | Gartner forecast | [Tom's Hardware summary](https://www.tomshardware.com/tech-industry/artificial-intelligence/ai-servers-will-consume-more-power-than-conventional-data-center-hardware-by-2027-gartner-forecasts) | Forecast via secondary report; find Gartner's own release |

**Not found / not used (research still open):**
- Water consumption: no verified figure retrieved, so the script says only that many sites use evaporating water. Google's environmental report and LBNL are the places to look.
- Dot-com data center revenue ($0.9 billion to $3.5 billion, 1999 to 2000) came from one trade article: not used.
- A shipping-container Google data center in 2003 and Microsoft's Natick underwater pilot: not verified, not used. Both would suit a short beat if confirmed.
- Loudoun MW totals vary widely by tracker (9,211 MW to 17,378 MW statewide): not used.
- xAI Colossus: build-time and size claims are company statements and independently disputed: not used.
- Stock/photo licences for SAGE, CERN and data center images: to find.

**Distinctions kept** (as the brief requires): installed vs consumed (Abilene planned vs running); energy (TWh) vs power (kW, GW) used separately; storage vs processing stated as separate jobs; traffic vs capacity (the Virginia debunk); one building vs a network of buildings (hyperscale count vs one region); training vs inference (labelled as estimates).

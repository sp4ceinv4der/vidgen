# Scene breakdown (Deliverable 6)

Maps each part of the narration (paragraph numbers from `script.md`) to the app's visual types. Times are estimates at 148 words per minute; production measures the real narration, and the app clamps footage shots to 4-10 s (`config/production.json`), so each `clip` row below becomes several shots when the planner searches stock.

Legend: **anim** = drawn by our templates (no cost), **stock** = Pexels/Pixabay/Wikimedia via `src/media/`, **grok** = Grok video, paid, the owner approves each clip, **archival** = licensed photographs.

| Scene | Ch | Narration | Start | ~Sec | Type | Template | Visual concept | Assets / instructions | In |
|---|---|---|---|---|---|---|---|---|---|
| s01 | 1 | 1.0-1 | 0:00 | 17 | stock | clip | London street thermometer / hot city, heat haze, people with water | Stock search: London heatwave 2022, street thermometer, empty hot street. Fallback: Grok clip. | fade |
| s02 | 1 | 1.2-3 | 0:17 | 24 | anim | statement | Two incident cards: 'Google London / Oracle UK South, 19 July 2022', figure '~40 °C'  | On-screen: 'cooling failure, part of capacity offline'. All text from F1/F2. | dip |
| s03 | 1 | 1.2-3 | 0:17 | 24 | grok | clip | Slow push-in on an anonymous grey data center exterior under a white-hot sky, heat shimmer on the roof units | Grok prompt A (see Appendix): exterior, dusk-white sky, rooftop chillers, no logos, no text. | fade |
| s04 | 1 | 1.4-5 | 0:40 | 17 | stock | clip | Quick montage of everyday use: streaming on a phone, photo backup, voice assistant | Stock: 3 short shots of hands and screens; no brand UIs. | fade |
| s05 | 1 | 1.6-7 | 0:57 | 24 | anim | kinetic | Question card: 'Where does the internet actually live?' then a line list: concrete, copper, diesel, chilled water | kinetic, 2 lines, cue on sentences 0 and 2 | dip |
| s06 | 2 | 2.0-1 | 1:21 | 21 | stock | clip | Thumb presses play on a phone; the screen is not shown, only the face lit by it | Stock: 'person watching phone'; no brand UI visible | fade |
| s07 | 2 | 2.1-2 | 1:25 | 28 | anim | globe | Request hops: home to a data hub, then across the ocean along a cable arc | globe places: London, Virginia Beach, Ashburn; links 0-1, 1-2. Illustrative route, label it so. | fade |
| s08 | 2 | 2.3-4 | 1:53 | 21 | grok | clip | Cutaway diagram-like animation: three glowing lanes labelled by shape not text: moving, storing, processing, entering one building | Grok prompt B: clean isometric cutaway, three coloured channels. If it renders text, reject. | fade |
| s09 | 2 | 2.5 | 2:15 | 19 | anim | unfold | Paper unfolds listing the four steps: who you are / find the file / send in pieces / nearest copy | unfold, 3 body lines, cue 0 | wipe |
| s10 | 2 | 2.6 | 2:34 | 21 | anim | statement | Claim vs reality: '70%' struck vs '~23% of international capacity touches the US' (TeleGeography) | statement; figure 23%, source line TeleGeography blog | dip |
| s11 | 2 | 2.7 | 2:55 | 20 | anim | map | Zoom to Virginia coast: Virginia Beach cable landing, line to Ashburn, ~220-230 miles; camera move | map with camera, 2 places, 1 land route (illustrative line) | fade |
| s12 | 3 | 3.0-2 | 3:21 | 35 | archival | photo | SAGE direction center and the AN/FSQ-7 console photographs, year 1950s, caption | Commons / US Air Force public-domain photos; find via `media` search, record licence. | dip |
| s13 | 3 | 3.1-3 | 3:28 | 36 | anim | artifact | SAGE as an artifact card: 49,000 tubes, ~250-275 tons, up to 3 MW, two computers | artifact, specs from F6 only, cue per sentence | fade |
| s14 | 3 | 3.4 | 4:05 | 13 | archival | photo | ENIAC / early computer room, then an 1980s server closet | content/images/web/eniac-1946.jpg (exists); IBM PC 1981 (exists) | fade |
| s15 | 3 | 3.5-6 | 4:18 | 16 | archival | place | CERN, Switzerland; the NeXT machine with its handwritten label | CERN image needed with licence check; place template on Geneva photo | wipe |
| s16 | 3 | 3.7 | 4:34 | 21 | anim | timeline | 1992 MAE-East, 1998 Equinix Ashburn, 2001 Exodus bankruptcy, 2006 Dalles and AWS | timeline; events only from F7-F9 | fade |
| s17 | 3 | 3.8 | 4:55 | 11 | anim | kinetic | Card: 'The bubble burst. The buildings stayed.' (no revenue chart: no verified series yet) | kinetic | dip |
| s18 | 3 | 3.9-10 | 5:06 | 26 | archival | place | The Dalles, Oregon on the Columbia River; then a split card 'built for itself' / 'rented to anyone' | place template on a licensed photo or aerial of The Dalles; do not pin AWS facility locations | fade |
| s19 | 4 | 4.0-1 | 5:32 | 27 | grok | clip | Wide, slow dolly down a long aisle of server racks, cold blue light, tiny technician at the far end | Grok prompt C. Generic-AI-room look is the risk: vary light, add visible cable trays and floor tiles. | dip |
| s20 | 4 | 4.1 | 5:39 | 20 | stock | clip | Real server racks close-up, rack doors, status lights | Stock (Pexels/Pixabay): 'server racks data center' x3, no brand marks | fade |
| s21 | 4 | 4.2 | 5:59 | 24 | grok | clip | Macro of a chip package with heat shimmer; then a GPU die lit from the side | Grok prompt D: macro, shallow depth of field, no text or logos | fade |
| s22 | 4 | 4.3 | 6:23 | 11 | stock | clip | Cable trays overhead, bundles of fibre, switch ports | Stock: 'network cables data center ceiling' | fade |
| s23 | 4 | 4.4 | 6:34 | 21 | anim | bars | Hyperscale count: 1,360 total, 580 US (end 2025, Synergy). Two bars, definition line | bars; source line; label 'operational hyperscale data centers' | wipe |
| s24 | 4 | 4.5-6 | 6:55 | 28 | grok | clip | Cutaway: one rack, one drive fails (dim), a technician slides in a replacement, lights green again; nothing else changes | Grok prompt E; consistent technician across clips | fade |
| s25 | 4 | 4.7 | 7:23 | 7 | anim | kinetic | 'Something is always breaking.' held, then 'Except one thing hits everything at once.' | kinetic motif narrows | dip |
| s26 | 5 | 5.0-1 | 7:30 | 19 | anim | kinetic | 'Every watt becomes heat.' Heater-that-does-math line | kinetic, 2 lines | fade |
| s27 | 5 | 5.2 | 7:49 | 20 | grok | clip | Cutaway animation of the power chain: grid line, transformer, battery hall, generator yard, racks, each lighting in order | Grok prompt F: realistic equipment, no labels; labels added as text cards | dip |
| s28 | 5 | 5.2 | 7:49 | 20 | stock | clip | Real diesel generator yard and battery room | Stock: 'backup generators data center' | fade |
| s29 | 5 | 5.3 | 8:09 | 17 | grok | clip | Airflow cutaway: cold aisle blue, hot aisle orange, arrows of air through racks | Grok prompt G (airflow); accept only if physics reads right | fade |
| s30 | 5 | 5.4-5 | 8:26 | 34 | anim | bars | PUE: 1.0 ideal, Google fleet 1.09 (2024, self-reported), industry average ~1.54 (Uptime 2025) | bars; unit 'PUE (lower is better)'; sources on card | fade |
| s31 | 5 | 5.6 | 9:01 | 17 | anim | bars | Rack power: ~7.5 kW survey average vs ~120 kW Nvidia GB200 NVL72 (vendor spec) | bars; note 'one product vs a survey average' | wipe |
| s32 | 5 | 5.7 | 9:18 | 12 | grok | clip | Liquid cooling close-up: coolant lines running to cold plates on a server board | Grok prompt H | fade |
| s33 | 5 | 5.8-9 | 9:30 | 19 | anim | statement | Callback to London: 'Redundant cooling. Failed together.' Figure: 1 afternoon | statement; text from F1/F26 | dip |
| s34 | 5 | 5.10 | 9:49 | 21 | stock | clip | Strasbourg fire: archival/news footage only if licensed; otherwise a map card with the date | Likely map/place card; no re-enactment of the fire | dip |
| s35 | 5 | 5.11 | 10:10 | 11 | anim | kinetic | 'Half of the cloud is the software.' bridge card | kinetic | fade |
| s36 | 6 | 6.0-1 | 10:22 | 22 | anim | unfold | Paper unfolds: 'The cloud = rented computers, paid by use' | unfold | fade |
| s37 | 6 | 6.2 | 10:44 | 21 | anim | map | Region and zones: one region, three separate sites, short links between them (schematic, labelled as such) | map schematic or `unfold` diagram; never a real facility map | fade |
| s38 | 6 | 6.3-4 | 11:05 | 28 | anim | search | Facebook outage 2021: generic app icons going grey, a 'server not found' result; no real brand UI | search template with generic names | dip |
| s39 | 6 | 6.5 | 11:33 | 15 | anim | timeline | Three outages on one line: Feb 2017, Oct 2021, Oct 2025, with durations only where sourced | timeline | wipe |
| s40 | 6 | 6.6 | 11:48 | 21 | grok | clip | An address book page where one entry goes blank and arrows lose their destination | Grok prompt I; abstract metaphor, no text | fade |
| s41 | 6 | 6.7-8 | 12:08 | 28 | anim | globe | US-EAST-1 region: pin Northern Virginia twice (2017, 2025) | globe, 1 place, link none | fade |
| s42 | 6 | 6.9 | 12:36 | 16 | anim | kinetic | 'Someone else's building. Your trust.' | kinetic | dip |
| s43 | 7 | 7.0-2 | 12:53 | 36 | anim | bars | US data center electricity: 58 TWh (2014) to 176 TWh (2023), Berkeley Lab | bars; units TWh/year; source line | fade |
| s44 | 7 | 7.2-3 | 13:16 | 30 | anim | bars | World: 415 TWh (2024), 485 TWh (2025) measured/estimated; ~950 TWh 2030 labelled PROJECTION (IEA) | bars; hatch/label for projection if supported, else separate card | fade |
| s45 | 7 | 7.4-5 | 13:47 | 34 | anim | bars | Texas + Midwest share: 33% of operating US hyperscale capacity vs 53% of the pipeline (Synergy, end 2025) | bars | wipe |
| s46 | 7 | 7.6 | 14:21 | 5 | anim | kinetic | 'A new kind of customer.' | kinetic | dip |
| s47 | 8 | 8.0-1 | 14:25 | 28 | anim | statement | +17% data centers vs +3% world electricity (2025); >$400B capex, +75% projected 2026 (IEA) | statement; two cards if needed | fade |
| s48 | 8 | 8.2-3 | 14:53 | 41 | anim | unfold | Training vs inference: two torn cards 'teach' / 'use'; inference larger (estimate) | unfold; label estimates | fade |
| s49 | 8 | 8.4 | 15:35 | 23 | anim | place | Abilene, Texas campus: planned 1.2 GW, 8 buildings; reported running: disputed | place with a licensed aerial photo, or globe pin; show both estimates | fade |
| s50 | 8 | 8.5 | 15:57 | 21 | grok | clip | Transmission lines and substation at dusk feeding a lit windowless campus | Grok prompt J, or stock 'substation power lines' | fade |
| s51 | 8 | 8.6-7 | 16:19 | 45 | anim | line | IEA 2030 projection line only if three real points are confirmed (415 / 485 / 950); otherwise bars | line, scale linear, note 'projection' | wipe |
| s52 | 9 | 9.0-2 | 17:04 | 20 | anim | globe | Three layers: cable landing, buildings, power plant; arcs between Virginia Beach, Ashburn, a plant icon | globe, 3 places | fade |
| s53 | 9 | 9.3-5 | 17:24 | 25 | grok | clip | Time-lapse style night shot of a data center campus, cooling plumes rising, one lit window row | Grok prompt K (night, wide) | dip |
| s54 | 9 | 9.6 | 17:49 | 13 | stock | clip | London street again, thermometer, quiet roofs: callback to scene 1 | reuse s01 stock footage from library | dip |
| s55 | 9 | 9.7 | 18:02 | 18 | anim | search | Search box: a generic query, endless results: bridge to the next episode | search template, neutral query; no brand | fade |
| s56 | 9 | 9.7 | 18:02 | 18 | anim | outro | Closing card: There Is No Cloud | outro, held in silence | fade |

Counts: {'stock': 8, 'anim': 33, 'grok': 11, 'archival': 4}. Covered narration: 20:33 (paragraphs shared by two rows, e.g. 3.2 and 5.6-7, are counted twice by design: they get two pictures).

## Appendix: Grok clip prompts (not sent; the owner approves each, paid at $0.02 per second in `config/pricing.json`)

Shared style (from `config/production.json`): realistic editorial documentary footage, restrained camera, fine film grain, muted grade, no distortion, nothing changing shape. No text, logos or readable screens in any clip. Recurring subject: one technician, grey work shirt, dark trousers, safety glasses on the head, no face close-ups.

| Id | Used in | Prompt |
|---|---|---|
| A | s03 | Wide exterior of an anonymous grey windowless data center building under a white, overexposed sky, rooftop cooling units, faint heat shimmer above them, empty car park, locked-off camera with a very slow push-in. No logos or text. |
| B | s08 | Clean isometric cutaway of a single building with three coloured light channels entering it and splitting inside. Matte surfaces, no text, no labels, slow orbit. |
| C | s19 | Slow dolly forward down a very long aisle of server racks, cold blue light from the ceiling, raised floor tiles, overhead cable trays, one small technician in grey at the far end. No signage. |
| D | s21 | Macro of a processor package on a circuit board, side-lit, faint heat shimmer above it, shallow depth of field, slow lateral slide. No markings. |
| E | s24 | Medium shot of one server rack: a drive tray with an amber light is pulled out by the same technician and replaced; the light turns green; nothing else in the rack changes. Static camera. |
| F | s27 | Realistic cutaway of a power chain: high-voltage line, transformer yard, a hall of battery cabinets, a row of diesel generators, then a server hall; lit one after another, slow pan along the chain. No labels. |
| G | s29 | Cross-section of a server hall: cold air in blue rising through floor tiles into the front of racks and hot orange air leaving the back to the ceiling. Static, physically plausible airflow. |
| H | s32 | Close-up of coolant tubing connecting to metal cold plates on a server board, tiny condensation, slow slide. No text. |
| I | s40 | Abstract: a paper address book page, one line of ink fades to blank, thin thread lines connecting other entries go slack. Overhead static camera. |
| J | s50 | Dusk, high-voltage pylons and a substation feeding a large lit windowless campus on a flat plain, slow aerial drift. |
| K | s53 | Night wide shot of a data center campus, cooling plumes rising in cold air, one long row of lit service windows, slow lateral move. |

Rules before sending: check `clips list` for repeats of subject, distance and light. A clip with readable text, warped racks or changing objects is rejected and never reused. Estimated spend: 11 clips x about 6 s x $0.02 = about $1.30, plus re-takes. Set a project video budget first.

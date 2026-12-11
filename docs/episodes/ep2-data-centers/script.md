# There Is No Cloud: full narration (Deliverable 5)

Draft v1, imported into the app as project `f144619f-029a-452a-ad29-650aff9639a5` (not approved, not fact-checked).
Words: 2715. Timings assume 148 words per minute (the app's range is 140 to 155); real timings come from measured narration. Fact ids (F1...) refer to the research dossier.


## Chapter 1: The Cloud Overheated  [0:00]

*Production note: Hook (opening C). Open on a London street thermometer, then an anonymous grey building. Keep the incident exact: partial capacity, some customers, one afternoon. Do not claim 'the internet went down'.*

**1.0** On the nineteenth of July, 2022, London reached about 40 degrees Celsius. It was the hottest day Britain has ever recorded. [F2]

**1.1** And somewhere in the city, inside buildings most Londoners could not point to on a map, the machines began to fail.

**1.2** Google and Oracle both reported that cooling problems in their London data centers took part of their capacity offline. Google said several redundant cooling systems failed at the same time. For some customers, servers simply stopped. [F1]

**1.3** The word for those servers is virtual. Virtual machines, in the cloud. But nothing evaporated that day. A room got too hot. [F1]

**1.4** You use buildings like this every day. Every video you stream, every message you send, every photo you back up, every question you ask an AI assistant, is stored or computed inside one.

**1.5** And almost nobody can tell you where they are.

**1.6** So here is the question. Where does the internet actually live? What is inside those buildings? Why do they overheat? And why is the world now racing to build far more of them?

**1.7** Underneath your screen there is an industry of concrete, copper, diesel generators and chilled water. This is the story of the building behind the click.


## Chapter 2: Follow a Click  [1:21]

*Production note: Visual journey of one request: phone, router, network, cable, building. Three jobs: moving, storing, processing. Debunk the Virginia 70% claim fairly. Previous episode is mentioned in one sentence only; the chapter must work for a newcomer.*

**2.0** Let's follow one ordinary action. You press play on a video.

**2.1** Your phone sends a short request to your router. Your router hands it to your internet provider. From there it is passed from network to network, like a parcel changing trucks, until it reaches the place that holds the video.

**2.2** If that place is on another continent, the request goes under the sea. Cables on the ocean floor carry nearly all intercontinental traffic. They are the roads of the internet. [F23]

**2.3** But roads have to lead somewhere. And there are really three different jobs here.

**2.4** Moving data is the job of the networks and cables. Storing data is a second job. Processing it, which means doing calculations, is a third. A data center is where the last two happen, wired into the first.

**2.5** When you press play, one machine checks who you are. Another finds the video file. Another sends it to you in pieces, at a quality your connection can handle. Often a copy is already stored close to your city, so the request never crosses an ocean at all.

**2.6** Now, you may have heard that seventy percent of the world's internet traffic flows through northern Virginia. It is one of the internet's favorite statistics, and it does not hold up. TeleGeography found that only about 23 percent of the world's international internet capacity connects to the United States at all. [F17]

**2.7** But the legend points at something real. Loudoun County, Virginia, describes itself as home to the highest concentration of data centers in the world. And the cables are close. The MAREA and BRUSA cables come ashore at Virginia Beach, a couple of hundred miles from the data centers around Ashburn. [F17, F18]

**2.8** So the click has arrived. But why there? And where did buildings like this come from?


## Chapter 3: Before the Cloud  [3:21]

*Production note: History in four beats: SAGE, the first web server, MAE-East and Equinix, the dot-com boom and bust, 2006. Use real archival images only (ENIAC, SAGE, CERN, Equinix history); any Grok image is an illustration and must be disclosed.*

**3.0** The story starts long before the web, with a computer so big that it needed a building.

**3.1** In the 1950s, the United States built an air defense network called SAGE. Each site ran a machine with about 49,000 vacuum tubes. It weighed more than 200 tons and could draw up to three megawatts of power. [F6]

**3.2** All those tubes made heat, so the building came with industrial air conditioning. And every site had two computers, one working and one on hot standby, in case the first failed. [F6]

**3.3** Power, cooling, and a backup for everything. Seventy years ago, the three obsessions of every modern data center were already there. [F6]

**3.4** For decades after that, important computers lived in protected rooms inside the organizations that owned them. Computers shrank. The need for a safe room with steady power and cold air did not.

**3.5** In 1990, the first web server was a single NeXT computer at CERN, in Switzerland. Somebody stuck a handwritten label on it, telling people not to switch it off. [F25]

**3.6** That was the entire infrastructure of the web. A label. [F25]

**3.7** Then the web exploded, and a single room stopped being enough. In 1992, networks began swapping traffic at an exchange called MAE-East near Washington, which later spread into Northern Virginia. In 1998, a company called Equinix opened a data center in Ashburn, a neutral building where rival networks could plug into each other. [F7]

**3.8** Companies like Exodus Communications rented out space and bandwidth to anyone who wanted a website. Then the dot-com bubble burst, and Exodus filed for bankruptcy in 2001. [F8]

**3.9** The buildings did not disappear. And in 2006, two things happened. Google opened The Dalles, in Oregon, its first data center that it owned and ran itself. And in March, Amazon began renting out storage over the internet, with computing following within months. [F9]

**3.10** One company built a machine for itself. The other turned a machine into something anyone could rent. Let's go inside. [F9]


## Chapter 4: Inside the Machine  [5:32]

*Production note: Wide establishing shots first, then close-ups. Explain rack, server, CPU, GPU, storage, network in one pass each. The general statements about building size are descriptive, not statistics. Synergy count is used once, with date.*

**4.0** Walk into a modern data center and the first surprise is how little of it is for people.

**4.1** It is a warehouse of racks. A rack is a tall metal frame, and each one holds servers stacked like pizza boxes. A server is just a computer with no screen. A large building can hold many thousands of them, in rows that run farther than you can see.

**4.2** Inside most servers sits a CPU, a general-purpose processor that does one thing after another very quickly. Beside it are drives that store data. And increasingly, there are GPUs. A GPU was designed to draw video game graphics, by doing huge numbers of simple calculations at the same time. That turns out to be exactly the math behind artificial intelligence.

**4.3** Tying it all together is the network. Switches connect every server to its neighbors and to the outside world, and the cables run through trays overhead like roots.

**4.4** How many buildings like this exist? Synergy Research counted around 1,360 hyperscale data centers at the end of 2025. Hyperscale means built by the very largest companies, at the very largest size. About 580 of them were in the United States. Other counts differ, depending on the date and the definition. [F16]

**4.5** Now, here is the design philosophy, and it explains everything that follows. The plan is not that nothing will break. The plan is that something is always breaking.

**4.6** So nothing has only one copy. Data is stored on several drives. Servers are connected through more than one path. Power arrives from more than one source. When a part fails, a technician swaps it, and the customers never notice.

**4.7** That is the theory. But there is one enemy that does not break one thing at a time.


## Chapter 5: The War Against Heat  [7:30]

*Production note: Strongest engineering chapter. Order: heat physics, power chain, cooling, PUE with its caveat, density jump, then redundancy failing together (London, OVH). OVH cause is NOT confirmed: say suspected. Water use is deliberately not quantified until a primary source is fetched.*

**5.0** Almost every watt of electricity a computer uses leaves the building as heat. A server is, in a very real sense, a heater that happens to do math. [F27]

**5.1** So a data center is two systems fighting each other. One pushes electricity in. The other pushes heat out. [F27]

**5.2** Power arrives from the grid, passes through transformers, and then through batteries called UPS units. Those batteries are not meant to run the building. They carry it for the few minutes it takes for diesel generators to start. The generators are the long-term plan, and they can run for days. [F22]

**5.3** Then the cooling. The simplest method is air. Servers face rows of cold air on one side and exhaust hot air on the other, and large fans and chillers carry that heat away. Many sites also use evaporating water to shed it.

**5.4** Engineers score all of this with one number. It is called PUE, power usage effectiveness. It divides the whole building's electricity by the electricity that reaches the computers. A perfect score is 1.0, meaning no energy is spent on anything but computing. [F10]

**5.5** Google reports a fleet-wide PUE of 1.09 for 2024. That is Google's own figure, for buildings it designed around cooling. An industry survey by the Uptime Institute put the average near 1.54 for 2025. Different companies measure differently, but the gap is real. [F10]

**5.6** But now the problem is getting harder. The average rack in that same survey draws about seven and a half kilowatts. One Nvidia rack of AI chips is specified at about 120. That is roughly sixteen times more heat in the same footprint. [F11]

**5.7** Air cannot carry that much heat away. So the newest racks use liquid. Pipes of coolant run right up to the chips, because water holds far more heat than air. [F11]

**5.8** Now back to London. The buildings had backups. Google called the cooling systems redundant. And they failed together. [F1, F26]

**5.9** That is the catch. Redundancy protects you from one thing breaking. It does not protect you from something that attacks every copy at once, and heat is exactly that. [F26]

**5.10** Or take Strasbourg, in March 2021. A fire destroyed one data center operated by the French company OVHcloud, and damaged another. Firefighters found battery backup systems burning. The cause had not been officially confirmed in the reports we found. And some customers learned that their backups were stored in the same building. [F15]

**5.11** So heat is the reason these buildings are hard to build. But the buildings are only half of what people call the cloud. What is the other half?


## Chapter 6: The Cloud Is Not a Cloud  [10:22]

*Production note: Define cloud in one plain sentence, then the region/zone design, then three failures of different kinds (command, command, software automation). Say plainly that S3 2017 and the 2025 event were both in US-EAST-1. Interpretation of dependence on that region must be flagged as interpretation.*

**6.0** Here is the least mysterious definition of the cloud. It is renting someone else's computers, in someone else's data center, over the internet, and paying for what you use. [F9]

**6.1** Before that, a company had to buy its own servers and house them. Now it can switch capacity on in minutes, and switch it off again. [F9]

**6.2** To make that safe, providers divide the world into regions. A region contains several availability zones, and each zone is one or more separate data centers, placed far enough apart that one fire or one power failure should not take down the rest, but close enough to work as a single system. [F24]

**6.3** On paper, it is almost bulletproof. Then you read the outage reports.

**6.4** In October 2021, Facebook, Instagram and WhatsApp vanished for about six hours. Facebook said a command meant to check the capacity of its backbone network, run during routine maintenance, instead disconnected its data centers from each other. Its servers could no longer be found. Reports said that engineers' own tools were affected too, which slowed the repair. [F12]

**6.5** In February 2017, an Amazon engineer debugging a billing system typed a command that removed far more servers than intended, and a large part of Amazon's storage service stopped. Websites across the internet broke with it. [F14]

**6.6** And in October 2025, a service inside Amazon's Northern Virginia region lost an entry in its address book. A rare timing flaw in the automation that manages it left a record empty, and the automation could not repair it. It took about fourteen and a half hours for everything to recover. [F13]

**6.7** Look at what failed each time. Not the buildings. Not the servers. The instructions that tell machines how to find each other. [F12, F13, F14]

**6.8** Notice something else. The 2017 and 2025 events were both in the same Amazon region, in Northern Virginia, which many services rely on. That is an interpretation, but it fits the pattern. The cloud spreads machines around the world, and people still choose the same few places. [F13, F14]

**6.9** So the cloud is not a place that cannot fail. It is a way of renting someone else's buildings, and trusting them to design around failure. Mostly, they do. And the demand on those buildings is growing faster than ever.


## Chapter 7: The Internet's Growing Appetite  [12:53]

*Production note: Short, chart-led. Keep US and global series separate: they measure different things. Say that these are estimates by agency and year.*

**7.0** Everything we do online ends up as electricity. For years the demand came from ordinary things: streaming video, social media, online shopping, business software moving to the cloud.

**7.1** In the United States, Berkeley Lab estimated that data centers used 58 terawatt-hours of electricity in 2014, and 176 in 2023. That is three times as much in nine years. [F5]

**7.2** Worldwide, the International Energy Agency estimated 415 terawatt-hours in 2024, about one and a half percent of all the electricity used on Earth. It had been growing about 12 percent a year. [F3]

**7.3** A terawatt-hour is a lot of electricity, but one and a half percent sounds small. So here is the catch. That one and a half percent is not spread evenly. It is packed into a few places, and it is growing very fast. [F3]

**7.4** And the map is changing. At the end of 2025, Texas and the Midwest held about a third of the operating hyperscale capacity in the United States. But about half of the new capacity in the pipeline was planned for those same regions, according to Synergy Research. The buildings are moving toward land, and toward power. [F28]

**7.5** That is the quiet shift. The first data centers were built where the networks were, near exchanges like Ashburn. The newest are being built where the electricity is. [F7, F28]

**7.6** What changed in the last few years? A new kind of customer.


## Chapter 8: The AI Infrastructure Race  [14:25]

*Production note: Explain training vs inference in one pass. Separate estimates from projections. The Abilene site's status is disputed: present it as planned vs reported running. Do not name winners or predict a bubble.*

**8.0** In 2025, according to the International Energy Agency, electricity demand from data centers grew by 17 percent. Electricity demand in the world as a whole grew by about 3. And demand from data centers built for AI grew faster still. [F4]

**8.1** Money followed. The agency estimated that five large technology companies spent more than 400 billion dollars on capital investment in 2025, and projected another 75 percent increase in 2026. [F19]

**8.2** Gartner forecast that servers built for AI would use about 95 terawatt-hours in 2025 and about 175 in 2026. That is a forecast, but it shows how steep the line is. [F29]

**8.3** There are two different jobs here. Training is teaching an AI model, which can take thousands of chips running for weeks. Inference is using it, every time you ask a question. Training is the spectacular part. But the estimates suggest that inference may already be the larger share of the electricity, and forecasts say it overtakes training within a few years. Companies rarely publish these numbers, so treat them as estimates. [F21]

**8.4** The scale of a single project shows the change. In Abilene, Texas, OpenAI, Oracle and the builder Crusoe planned a campus of eight buildings and 1.2 gigawatts, about the output of a large power plant. How much of it was running in 2026 is disputed. One estimate said about a quarter. Another report was more cautious. [F20]

**8.5** Why is power now the main constraint? Because every one of those chips turns into heat, and every rack needs the liquid cooling we saw earlier, and every building needs a connection to a grid that was not designed for it. The agency describes a scramble for electricity, grid connections, chips and capital. [F4, F11]

**8.6** And the forecasts? The agency's projection is that data centers roughly double to about 950 terawatt-hours by 2030, around 3 percent of global electricity. That is a projection, not a fact. Berkeley Lab's own scenarios for the United States span hundreds of terawatt-hours, because nobody knows how fast AI will be adopted, or how efficient the chips will become. [F4, F5]

**8.7** What we do know is the direction. Each new generation of chips is more efficient, and each new generation of demand uses more than the efficiency saves. The race is not only to build better models. It is to build the buildings, the power plants and the cooling that can run them.


## Chapter 9: The Physical Internet  [17:04]

*Production note: Return to London. Tie cables to buildings in one image: Virginia Beach landing, Ashburn campuses, one power line. Bridge to the next episode as a question, not a teaser. End on the single idea.*

**9.0** So, where does the internet actually live?

**9.1** Not in the sky. Not in a cloud. It lives in three layers, and all of them are physical.

**9.2** Cables carry it. They run across ocean floors and come ashore at places like Virginia Beach, then run inland to the campuses around Ashburn. [F18, F23]

**9.3** Buildings hold it and think for it. Racks, drives, chips, and a fight against heat that never ends. [F27]

**9.4** And power plants feed it, through lines and generators and batteries, a share of the world's electricity that is growing every year. [F4]

**9.5** The cloud is just the nickname we gave to all of that, so that we would not have to think about it.

**9.6** On that day in London, we were reminded. A thermometer climbed, a cooling system gave up, and the most weightless thing in our lives had weight, heat and a street address. [F1, F2]

**9.7** There is one more question hiding inside these buildings. Billions of pages, videos and answers are stored in them. When there is that much, who decides which ones you see? That is the story of the browsers, and the search engines that learned to answer.


**Total narration: 18:20.** Silence at transitions, the lead-in and the closing card add about 1 to 1.5 minutes in the render.
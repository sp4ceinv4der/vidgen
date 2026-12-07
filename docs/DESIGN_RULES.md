# AI VOX-STYLE YOUTUBE CHANNEL — PRODUCTION GUIDELINES

## 1. Project Context

The software is already developed and has been successfully tested with a 2-minute video.

The goal is to evolve the existing software into a reliable, scalable AI-powered documentary and explainer video production system inspired by Vox-style storytelling.

**Important:** Do not rebuild the software from scratch. Do not unnecessarily modify working architecture, existing integrations or tested functionality.

Focus on improving production settings, creative direction, consistency, automation, quality control and scalability.

The production system uses:
- JavaScript for charts, maps, timelines and data visualizations.
- Grok for AI-generated animations and motion sequences.
- AI-generated voiceover for narration.
- Automated video assembly and editing.
- AI-assisted research, scriptwriting and scene planning.

## 2. Overall Creative Direction

The channel should have a recognizable editorial documentary identity.

### General style
- Vox-inspired explanatory journalism.
- Modern editorial documentary aesthetics.
- Intelligent, engaging and accessible storytelling.
- Visually sophisticated but not unnecessarily complicated.
- Strong emphasis on explaining complex subjects simply.
- Consistent visual identity across different topics.

### Audience
Curious general audience interested in:
- Geopolitics.
- Economics.
- History.
- Technology.
- Science.
- Society and culture.
- Global events.
- Interesting and counterintuitive facts.

### Tone
- Intelligent.
- Conversational.
- Confident.
- Informative.
- Neutral and evidence-based.
- Avoid unnecessary sensationalism.

## 3. Video Format and Technical Standards

Recommended default settings:

- Aspect ratio: 16:9.
- Resolution: 1920×1080 minimum.
- Frame rate: 30 FPS.
- Audio sample rate: 48 kHz.
- Typical video duration: 8–12 minutes.
- Target narration speed: 140–155 words per minute.
- Scene duration: approximately 4–10 seconds, depending on complexity.
- Subtitles: enabled by default.

The system should support configurable video duration and resolution rather than hardcoding these values.

## 4. Storytelling and Scriptwriting

Every video should have a clear narrative structure.

### Recommended structure

1. Hook — introduce an intriguing question, contradiction or unexpected fact.
2. Context — explain the background and why the subject matters.
3. Investigation — explore the underlying mechanisms, events and evidence.
4. Revelation — present the most important discovery or explanation.
5. Conclusion — provide a meaningful takeaway.

### Scriptwriting principles

- Start with a compelling hook within the first 5–15 seconds.
- Avoid generic introductions.
- Maintain curiosity throughout the video.
- Use open loops and callbacks where appropriate.
- Explain complex ideas through concrete examples.
- Introduce statistics with context.
- Avoid unnecessary repetition.
- Every scene should communicate one primary idea.
- Narration should sound natural when spoken aloud.
- Avoid robotic transitions between chapters.
- End with a meaningful conclusion rather than a generic outro.

### Pacing

- Use visual changes that correspond to narration.
- Introduce pattern interrupts approximately every 20–40 seconds.
- Allow sufficient time to understand complex charts and maps.
- Avoid unnecessary visual changes.
- Use silence and pauses strategically before important revelations.

## 5. Visual Identity and Art Direction

Establish a consistent visual language across all videos.

### Recommended characteristics

- Editorial documentary design.
- Minimalist but expressive compositions.
- Bold sans-serif typography.
- Consistent color palette of approximately 3–5 colors.
- Off-white and charcoal backgrounds where appropriate.
- Subtle paper and film textures.
- Restrained use of gradients.
- Clean information hierarchy.
- Readable labels and captions.
- Consistent visual treatment of titles and statistics.

### Motion design

- Smooth transitions.
- Subtle camera movements.
- 2.5D parallax effects.
- Kinetic typography.
- Sequential chart animations.
- Smooth map zooms and pans.
- Occasional visual reveals.
- Purposeful transitions between different visual formats.

Avoid excessive animation. Static compositions should also be used to give viewers time to process information.

## 6. JavaScript Visualization Guidelines

JavaScript should be responsible for all visualizations requiring factual accuracy, precise positioning or readable data.

### Recommended technology

- D3.js: primary visualization engine.
- MapLibre GL JS: geographic maps.
- GeoJSON: geographic data.
- GSAP: animation and timeline coordination.

### Supported visualization types

- Bar charts.
- Line charts.
- Pie charts when appropriate.
- Choropleth maps.
- Population density maps.
- Flow maps.
- Migration maps.
- Historical border comparisons.
- Animated timelines.
- Sankey diagrams.
- Before-and-after comparisons.
- Geographic route visualizations.
- Data-driven infographics.
- 3D globe visualizations where useful.

### Visualization rules

- Use verified datasets.
- Always display units.
- Ensure labels remain readable.
- Use appropriate scales.
- Avoid misleading axes.
- Use consistent colors.
- Animate data progressively.
- Use accurate geographic coordinates.
- Include source attribution.
- Never fabricate statistics.
- Avoid unnecessary decorative elements.

### Map-specific requirements

Maps should be geographically accurate.

Use:
- Real geographic boundaries.
- Correct coordinates.
- Appropriate map projections.
- Accurate country and regional names.
- Clearly distinguishable borders.
- Appropriate historical boundaries when discussing historical events.

Generated AI maps should not be used as authoritative geographic representations.

## 7. Grok Animation Guidelines

Grok should be used primarily for cinematic animation, atmospheric visuals and bringing static imagery to life.

### Preferred visual style

- Cinematic editorial animation.
- Documentary photography aesthetics.
- Natural lighting.
- Restrained camera movement.
- Subtle film grain.
- 2.5D parallax.
- Realistic environmental movement.
- Consistent color grading.

### Animation principles

- Prefer one primary action per scene.
- Avoid unnecessary movement.
- Use slow camera pans, dolly movements and zooms.
- Preserve the subject's appearance.
- Maintain environmental continuity.
- Keep lighting direction consistent.
- Avoid visual distortions.
- Avoid random object transformations.
- Match animation timing to narration.

### Continuity requirements

Across related scenes, preserve:
- Character appearance.
- Clothing.
- Physical proportions.
- Environment.
- Object positions.
- Lighting.
- Color grading.
- Camera direction where relevant.

### Important separation of responsibilities

Grok:
- Cinematic imagery.
- Animated photographs.
- Historical atmosphere.
- Illustrative scenes.
- Environmental animation.
- Abstract visual metaphors.

JavaScript:
- Charts.
- Maps.
- Timelines.
- Statistics.
- Geographic boundaries.
- Labels.
- Data visualizations.

Do not ask Grok to generate precise charts, maps, numerical labels or factual infographics.

## 8. Voiceover and Audio

### Voice characteristics

- Conversational documentary narration.
- Warm and mature voice.
- Confident delivery.
- Natural pacing.
- Neutral American English accent by default.
- Moderate emotional variation.
- Clear pronunciation.

### Audio settings

- Approximately 140–155 words per minute.
- 48 kHz audio.
- Background music below narration.
- Subtle documentary soundtrack.
- Purposeful sound effects.
- No unnecessary sound effects.
- Natural pauses before important statements.
- Consistent audio loudness.
- No clipping or distortion.

Consider separate audio profiles for:
- Geopolitics.
- History.
- Economics.
- Science.
- Technology.
- Investigative documentaries.

## 9. Research and Factual Accuracy

This should be a mandatory part of the production pipeline.

### Research principles

- Prioritize primary sources.
- Use credible independent sources for verification.
- Verify major factual claims.
- Verify statistics against original datasets whenever possible.
- Record publication dates.
- Distinguish established facts from interpretations.
- Explicitly qualify uncertain information.
- Avoid presenting speculation as fact.
- Check historical context.
- Check copyright and licensing of third-party media.

### Scene-level source tracking

Every factual scene should have an internal source record containing:

- Scene ID.
- Factual claim.
- Source title.
- Source URL.
- Source type.
- Publication date where available.
- Verification status.

Sources should also be collected for inclusion in the YouTube description.

AI-generated illustrations must never be presented as authentic historical footage or documentary evidence.

## 10. Editing and Pacing

Editing should follow narration and storytelling rather than arbitrary visual timing.

Recommended defaults:
- Average visual change: approximately 3–7 seconds.
- Transitions: approximately 0.3–0.7 seconds.
- Smooth chapter transitions.
- Occasional zoom effects.
- Strategic use of static compositions.
- Narration-driven scene synchronization.
- Avoid excessive transitions.
- Avoid repetitive animation patterns.

A complex visualization may remain on screen longer if the viewer needs time to understand it.

## 11. Accessibility

- Generate subtitles automatically.
- Ensure captions are synchronized.
- Maintain sufficient text contrast.
- Use readable font sizes.
- Avoid excessively small chart labels.
- Avoid rapid flashing.
- Avoid excessive visual complexity.
- Make important information understandable without relying exclusively on color.

## 12. YouTube Publishing

Prepare the following automatically where possible:

### Titles
- Curiosity-driven.
- Clear and informative.
- Avoid misleading clickbait.
- Communicate the central subject.

### Thumbnails
- One dominant visual element.
- Strong visual contrast.
- Minimal text, ideally 2–5 words.
- Consistent channel identity.
- Readable at small sizes.

### Description
- Brief video summary.
- Relevant chapters.
- Research sources.
- Relevant links.
- AI-generated content disclosures when applicable.

### Additional publishing assets
- SRT subtitles.
- Video chapters.
- End screens.
- Pinned comment suggestions.
- Shorts extracted from longer videos.

## 13. Production Pipeline

The recommended production workflow:

1. Topic research.
2. Source collection and verification.
3. Script generation.
4. Narrative structure validation.
5. Scene planning.
6. Visual assignment for each scene.
7. Voiceover generation.
8. Voiceover timing and transcription.
9. Grok animation generation.
10. JavaScript chart and map generation.
11. Visual and audio synchronization.
12. Video assembly.
13. Quality control.
14. Thumbnail and publishing asset generation.
15. Final export.

Each stage should be modular and independently configurable.

## 14. Quality Control

Introduce a quality-control stage before final export.

Check for:

### Technical problems
- Missing scenes.
- Incorrect aspect ratios.
- Rendering failures.
- Broken assets.
- Audio clipping.
- Missing audio.
- Subtitle synchronization errors.
- Incorrect frame rates.

### Visual problems
- Inconsistent characters.
- Incorrect map labels.
- Unreadable charts.
- Text overflow.
- Visual artifacts.
- Incorrect transitions.
- Inconsistent color grading.
- Excessive animation.

### Editorial problems
- Unsupported claims.
- Missing sources.
- Repeated information.
- Weak transitions.
- Poor pacing.
- Misleading visualizations.
- Incorrect narration timing.

The system should report errors and warnings rather than silently producing a defective video.

## 15. Configuration and Scalability

All important production parameters should be configurable.

Avoid hardcoding creative decisions into the application.

Consider organizing settings into independent profiles:

- Channel identity.
- Video format.
- Storytelling.
- Visual identity.
- JavaScript visualizations.
- Grok animation.
- Voiceover.
- Audio.
- Research.
- Editing.
- Accessibility.
- Publishing.
- Quality control.

Allow individual video projects to override default settings without modifying the global channel configuration.

Consider supporting reusable presets such as:

- Vox Editorial.
- Historical Documentary.
- Geopolitical Explainer.
- Science Explainer.
- Technology Documentary.
- Economic Investigation.

## 16. Instructions for Claude

Follow these priorities:

1. Preserve working functionality.
2. Identify existing settings and configuration mechanisms.
3. Compare existing functionality against these production guidelines.
4. Identify missing settings and useful improvements.
5. Separate mandatory features from optional enhancements.
6. Prioritize improvements that have the greatest impact on final video quality.
7. Avoid unnecessary dependencies and architectural complexity.
8. Keep existing integrations working.
9. Make production settings reusable across different video topics.
10. Ensure the system can scale from 2-minute tests to full-length 8–12-minute documentaries.

Before implementing significant changes, provide an assessment of the existing system and a prioritized improvement plan.

Do not implement every recommendation blindly. Distinguish between features already supported, features that need improvement and genuinely new capabilities.

**Final objective:** Build a consistent, reliable and scalable AI documentary production workflow that combines Vox-inspired storytelling, accurate JavaScript visualizations, stock videos and images where possible, or cinematic Grok animations where no stock videos available, high-quality narration and rigorous factual verification.
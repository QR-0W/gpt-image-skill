# Prompting & Multi-Turn Refinement Templates

Write visual descriptions in **English** for highest adherence; keep any text that must appear inside the image in its original language wrapped in quotes `"..."`.

## 1. Scientific / Research Comparison Diagram
```text
Use case: scientific-educational comparison diagram
Subject: Side-by-side architecture comparison of "Method A" (left) and "Method B" (right)
Layout: Clean horizontal two-panel schematic on a pure white background with clear vertical divider, numbered flow boxes connected by crisp thin arrows
Style: Publication-ready modern academic figure (Nature / NeurIPS style), flat vector-like aesthetic, high contrast, generous whitespace
Color palette: Muted slate blue, teal accent, soft warm coral highlight, charcoal typography
Text (verbatim): Left header "Method A", right header "Method B", bottom caption "Key Metric Comparison"
Constraints: Clean sans-serif typography, crisp alignment, zero garbled subtext, no decorative clipart, no watermark
```

## 2. 3D Clay Sculpt / Grey Model → Finished Painted Figure
```text
Use case: 3D garage-kit clay sculpt to finished painted collectible figure render
Subject: Transform the unpainted grey clay bust in Image 1 into a fully painted Japanese PVC/resin anime scale figure
Invariants (MUST stay unchanged): Exact sculpt geometry, facial proportions, eye gaze, heart-shaped hand gesture, hair strand flow, floating jagged crown with arrow, ornate baroque heart frame, wrapped ribbons, and bat wings
Materials & Paint: Smooth semi-matte skin with delicate blush shading, glossy magenta eyes with clear lens highlight, pearlescent pastel-silver hair with subtle gradient tips, gothic lavender-and-charcoal pleated dress with crisp fabric sheen, antique brushed-gold baroque frame with satin ribbons, matte dark plum bat wings
Lighting & Studio: Soft diffused studio lightbox photography, realistic subtle subsurface scattering and specular highlights on resin paint, clean neutral light-grey seamless studio backdrop
Constraints: Photorealistic painted prototype photography, no extra accessories, no text, no watermark
```

## 3. Multi-Turn Targeted Refinement (`refine --last`)
Always name **only what changes** and **repeat invariants**:
```text
Change ONLY: Replace the neutral studio backdrop and lighting with a dark velvet collector display case lit by warm golden candlelight rim-lighting and soft out-of-focus background bokeh.
Keep UNCHANGED: The exact painted figure, skin tone, hair color and strands, magenta eyes, facial expression, heart-hand pose, dress details, floating crown, bat wings, ribbons, and antique gold baroque frame.
Constraints: No text, no watermark, no distortion of face or hands.
```

## 4. Multi-Reference Composition (`edit --in target.png --in style_ref.png`)
Explicitly assign each image's role by number:
```text
Image 1 is the edit target (preserve exact layout and subject silhouette).
Image 2 is the lighting and color-palette reference only (do not copy its objects).
Apply Image 2's warm twilight lighting and muted teal-amber palette to Image 1 while keeping Image 1's subject, pose, and text labels identical.
```

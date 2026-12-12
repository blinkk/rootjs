import {describe, expect, it} from 'vitest';
import type {
  DomLayoutSnapshot,
  DomLeafNode,
  DomSectionNode,
  DomWordToken,
} from './dom-diff-snapshot.js';
import {
  computeStructuralDiff,
  mapHighlightsToAligned,
  mapYThroughBands,
} from './structural-diff.js';

function makeWordTokens(
  text: string,
  startX: number,
  y: number
): DomWordToken[] {
  const words = text.split(/\s+/).filter(Boolean);
  let x = startX;
  return words.map((word) => {
    const width = word.length * 8;
    const token: DomWordToken = {
      text: word,
      rect: {x, y, width, height: 20},
    };
    x += width + 6;
    return token;
  });
}

function makeTextLeaf(
  id: number,
  text: string,
  rect: {x: number; y: number; width: number; height: number},
  options?: {
    tag?: string;
    styleSig?: string;
    containerIds?: number[];
    sectionIndex?: number;
  }
): DomLeafNode {
  return {
    id,
    kind: 'text',
    tag: options?.tag || 'p',
    rect,
    text,
    styleSig: options?.styleSig || 'rgb(0,0,0)|transparent|16px|400',
    words: makeWordTokens(text, rect.x, rect.y),
    containerIds: options?.containerIds || [],
    sectionIndex: options?.sectionIndex ?? 0,
  };
}

function makeSection(
  index: number,
  y: number,
  height: number,
  textSig: string,
  tag = 'section'
): DomSectionNode {
  return {
    index,
    tag,
    rect: {x: 0, y, width: 1440, height},
    textSig,
    mediaSigs: [],
    styleSig: '',
  };
}

describe('computeStructuralDiff', () => {
  it('highlights only an inserted top banner and aligns shifted lower sections with a phantom spacer', () => {
    const before: DomLayoutSnapshot = {
      width: 1440,
      height: 500,
      canSliceBands: true,
      sections: [
        makeSection(0, 0, 60, 'Meadow & Root Boxes Farms', 'header'),
        makeSection(1, 60, 200, 'Hero Headline Subcopy'),
        makeSection(2, 260, 140, 'Family Box $54/wk'),
        makeSection(3, 400, 100, 'Footer Copyright 2026', 'footer'),
      ],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Meadow & Root',
          {x: 20, y: 20, width: 120, height: 20},
          {sectionIndex: 0}
        ),
        makeTextLeaf(
          2,
          'Hero Headline Subcopy',
          {x: 40, y: 100, width: 300, height: 32},
          {tag: 'h1', sectionIndex: 1}
        ),
        makeTextLeaf(
          3,
          'Family Box $54/wk',
          {x: 40, y: 300, width: 200, height: 24},
          {sectionIndex: 2}
        ),
        makeTextLeaf(
          4,
          'Footer Copyright 2026',
          {x: 40, y: 440, width: 220, height: 16},
          {sectionIndex: 3}
        ),
      ],
    };

    // Insert a 120px banner right below the header, pushing Hero, Pricing, and
    // Footer down by +120px with zero edits to those lower sections.
    const after: DomLayoutSnapshot = {
      width: 1440,
      height: 620,
      canSliceBands: true,
      sections: [
        makeSection(0, 0, 60, 'Meadow & Root Boxes Farms', 'header'),
        makeSection(1, 60, 120, 'New Spring Promo Free Delivery'),
        makeSection(2, 180, 200, 'Hero Headline Subcopy'),
        makeSection(3, 380, 140, 'Family Box $54/wk'),
        makeSection(4, 520, 100, 'Footer Copyright 2026', 'footer'),
      ],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Meadow & Root',
          {x: 20, y: 20, width: 120, height: 20},
          {sectionIndex: 0}
        ),
        makeTextLeaf(
          2,
          'New Spring Promo Free Delivery',
          {x: 40, y: 100, width: 320, height: 24},
          {sectionIndex: 1}
        ),
        makeTextLeaf(
          3,
          'Hero Headline Subcopy',
          {x: 40, y: 220, width: 300, height: 32},
          {tag: 'h1', sectionIndex: 2}
        ),
        makeTextLeaf(
          4,
          'Family Box $54/wk',
          {x: 40, y: 420, width: 200, height: 24},
          {sectionIndex: 3}
        ),
        makeTextLeaf(
          5,
          'Footer Copyright 2026',
          {x: 40, y: 560, width: 220, height: 16},
          {sectionIndex: 4}
        ),
      ],
    };

    const result = computeStructuralDiff(before, after);

    // Zero false positives on the 3 shifted lower sections!
    expect(result.counts).toEqual({added: 1, removed: 0, modified: 0});
    expect(result.beforeHighlights).toEqual([]);
    expect(result.afterHighlights).toHaveLength(1);
    expect(result.afterHighlights[0]).toMatchObject({
      kind: 'added',
      granularity: 'block',
      y: 60,
      height: 120,
    });

    // Phantom spacer generated on Before side to keep Hero/Pricing/Footer aligned.
    expect(result.hasShifts).toBe(true);
    expect(result.spacers).toHaveLength(1);
    expect(result.spacers[0]).toMatchObject({
      side: 'before',
      y: 60,
      height: 120,
    });
    expect(result.alignedHeight).toBe(620);

    // Hero y=60 on Before maps to aligned y=180 (matching After Hero y=180!).
    expect(mapYThroughBands(60, result.alignedBands, 'before')).toBe(180);
    expect(mapYThroughBands(180, result.alignedBands, 'after')).toBe(180);
  });

  it('produces word-level red/green highlights inside a shifted edited headline', () => {
    const before: DomLayoutSnapshot = {
      width: 1440,
      height: 300,
      canSliceBands: true,
      sections: [
        makeSection(0, 0, 60, 'Header Nav', 'header'),
        makeSection(
          1,
          60,
          240,
          'Fresh seasonal produce delivered weekly from farms'
        ),
      ],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Header Nav',
          {x: 20, y: 20, width: 100, height: 20},
          {sectionIndex: 0}
        ),
        makeTextLeaf(
          2,
          'Fresh seasonal produce delivered weekly from farms',
          {x: 40, y: 100, width: 500, height: 24},
          {tag: 'h1', sectionIndex: 1}
        ),
      ],
    };

    const after: DomLayoutSnapshot = {
      width: 1440,
      height: 380,
      canSliceBands: true,
      sections: [
        makeSection(0, 0, 60, 'Header Nav', 'header'),
        makeSection(1, 60, 80, 'Promo Announcement'),
        makeSection(
          2,
          140,
          240,
          'Fresh spring harvest delivered daily from farms'
        ),
      ],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Header Nav',
          {x: 20, y: 20, width: 100, height: 20},
          {sectionIndex: 0}
        ),
        makeTextLeaf(
          2,
          'Promo Announcement',
          {x: 40, y: 90, width: 200, height: 20},
          {sectionIndex: 1}
        ),
        makeTextLeaf(
          3,
          'Fresh spring harvest delivered daily from farms',
          {x: 40, y: 180, width: 500, height: 24},
          {tag: 'h1', sectionIndex: 2}
        ),
      ],
    };

    const result = computeStructuralDiff(before, after);
    expect(result.counts).toEqual({added: 1, removed: 0, modified: 1});

    // Two removed phrases ("seasonal produce" and "weekly") on Before.
    expect(result.beforeHighlights).toHaveLength(2);
    expect(
      result.beforeHighlights.every((h) => h.granularity === 'inline')
    ).toBe(true);

    // Aligned coordinates put the edited headline highlights at the same Y!
    const alignedBefore = mapHighlightsToAligned(
      result.beforeHighlights,
      result.alignedBands,
      'before'
    );
    const alignedAfterInline = mapHighlightsToAligned(
      result.afterHighlights.filter((h) => h.granularity === 'inline'),
      result.alignedBands,
      'after'
    );
    expect(alignedBefore[0].y).toBe(alignedAfterInline[0].y);
  });

  it('collapses all-removed card leaves into one clean red block highlight', () => {
    const before: DomLayoutSnapshot = {
      width: 1440,
      height: 300,
      canSliceBands: false,
      sections: [],
      containers: [
        {
          id: 10,
          tag: 'div',
          rect: {x: 800, y: 100, width: 300, height: 140},
          textSig: 'Winter pantry Preserved jams',
          leafIds: [2, 3],
          sectionIndex: -1,
        },
      ],
      leaves: [
        makeTextLeaf(
          1,
          'Organic greens',
          {x: 40, y: 100, width: 200, height: 24},
          {sectionIndex: -1}
        ),
        makeTextLeaf(
          2,
          'Winter pantry',
          {x: 820, y: 120, width: 140, height: 24},
          {containerIds: [10], sectionIndex: -1}
        ),
        makeTextLeaf(
          3,
          'Preserved jams',
          {x: 820, y: 160, width: 180, height: 20},
          {containerIds: [10], sectionIndex: -1}
        ),
      ],
    };

    const after: DomLayoutSnapshot = {
      width: 1440,
      height: 300,
      canSliceBands: false,
      sections: [],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Organic greens',
          {x: 40, y: 100, width: 200, height: 24},
          {sectionIndex: -1}
        ),
      ],
    };

    const result = computeStructuralDiff(before, after);
    expect(result.counts).toEqual({added: 0, removed: 1, modified: 0});
    expect(result.beforeHighlights).toHaveLength(1);
    expect(result.beforeHighlights[0]).toMatchObject({
      kind: 'removed',
      granularity: 'block',
      x: 800,
      y: 100,
      width: 300,
      height: 140,
    });
    expect(result.hasShifts).toBe(false);
  });

  it('detects style-only edits on matched elements with identical text', () => {
    const before: DomLayoutSnapshot = {
      width: 1440,
      height: 200,
      canSliceBands: false,
      sections: [],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Shop boxes',
          {x: 40, y: 80, width: 120, height: 36},
          {
            tag: 'button',
            styleSig: 'rgb(255,255,255)|rgb(24,24,27)|14px|600',
            sectionIndex: -1,
          }
        ),
      ],
    };

    const after: DomLayoutSnapshot = {
      width: 1440,
      height: 200,
      canSliceBands: false,
      sections: [],
      containers: [],
      leaves: [
        makeTextLeaf(
          1,
          'Shop boxes',
          {x: 40, y: 80, width: 120, height: 36},
          {
            tag: 'button',
            styleSig: 'rgb(255,255,255)|rgb(4,120,87)|14px|600',
            sectionIndex: -1,
          }
        ),
      ],
    };

    const result = computeStructuralDiff(before, after);
    expect(result.counts).toEqual({added: 0, removed: 0, modified: 1});
    expect(result.beforeHighlights[0].label).toBe('Style changed');
    expect(result.afterHighlights[0].label).toBe('Style changed');
  });
});

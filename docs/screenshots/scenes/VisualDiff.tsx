import {
  IconChevronDown,
  IconChevronUp,
  IconHighlight,
  IconLayoutAlignMiddle,
  IconLink,
  IconRefresh,
  IconRobot,
} from '@tabler/icons-preact';
import type {SceneMeta} from '../types.js';
import {Badge, CmsFrame} from '../ui/cms.js';
import {GardenScene, SproutMark, VEGGIE_TINTS, Veggie} from '../ui/garden.js';
import {PRODUCTS, SITE_COPY} from '../ui/site.js';

export const meta: SceneMeta = {
  id: 'cms-visual-diff',
  width: 960,
  height: 600,
  alt: 'The visual diff viewer in the Root.js CMS comparing the published and draft versions of a page side by side, highlighting a changed headline, edited body copy, and a newly added seasonal banner while keeping unchanged sections below aligned.',
};

/** Styles matching the CMS Compare page and `VisualDiffViewer` component. */
const VISUAL_DIFF_CSS = `
.vd {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 12px 18px 14px;
  gap: 10px;
  background: var(--cms-page-bg);
}
.vd__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.vd__top-left {
  display: flex;
  align-items: center;
  gap: 10px;
}
.vd__tabs {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--cms-border);
  border-radius: 6px;
  background: #f3f3f0;
  font-size: 11.5px;
  font-weight: 500;
}
.vd__tabs span {
  padding: 3px 10px;
  border-radius: 4px;
  color: #495057;
}
.vd__tabs .active {
  background: #fff;
  color: #1a1b1e;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.vd__docid {
  font-family: var(--cms-font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: #495057;
}
.vd__ai-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--cms-border);
  border-radius: 6px;
  background: #fff;
  font-size: 11.5px;
  font-weight: 600;
  color: #1a1b1e;
}
.vd__ai-btn svg {
  width: 14px;
  height: 14px;
  color: #495057;
}
.vd__toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.vd__toolbar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}
.vd__nav {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border: 1px solid var(--cms-border);
  border-radius: 6px;
  background: #fff;
  font-size: 11px;
  font-weight: 600;
  color: #495057;
}
.vd__nav svg {
  width: 13px;
  height: 13px;
  color: #868e96;
}
.vd__tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--cms-border);
  border-radius: 5px;
  background: #fff;
  color: #495057;
}
.vd__tool svg {
  width: 13px;
  height: 13px;
}
.vd__tool--active {
  background: var(--cms-active-bg);
  border-color: #a5d8ff;
  color: var(--cms-active-fg);
}
.vd__grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.vd__pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--cms-border);
  border-radius: 8px;
  background: #fff;
  overflow: hidden;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
}
.vd__pane-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--cms-border);
  background: #f9f9f7;
  font-size: 11px;
}
.vd__pane-meta {
  color: var(--cms-text-muted);
  font-size: 10.5px;
}
.vd__pane-dim {
  margin-left: auto;
  font-family: var(--cms-font-mono);
  font-size: 10px;
  color: var(--cms-text-muted);
}
.vd__page {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: #fbf7ef;
  color: #2b2a24;
  font-family: var(--cms-font);
}
.vd__site-nav {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 18px;
  font-size: 9px;
  font-weight: 500;
}
.vd__site-brand {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: -0.2px;
  margin-right: auto;
}
.vd__site-cart {
  padding: 3px 8px;
  border-radius: 20px;
  background: #3f6b3a;
  color: #fff;
  font-weight: 600;
}
.vd__hero {
  padding: 12px 20px 10px;
  text-align: center;
}
.vd__eyebrow {
  font-size: 7.5px;
  font-weight: 700;
  letter-spacing: 1px;
  text-transform: uppercase;
  color: #c8553d;
}
.vd__title-wrap {
  position: relative;
  display: inline-block;
  margin: 5px auto 6px;
  padding: 2px 8px;
  border-radius: 4px;
}
.vd__title {
  font-size: 20px;
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: -0.5px;
}
.vd__body {
  font-size: 9.5px;
  line-height: 1.55;
  color: #5c574b;
  max-width: 336px;
  margin: 0 auto;
}
.vd__ctas {
  display: flex;
  gap: 6px;
  justify-content: center;
  margin-top: 9px;
  font-size: 8.5px;
  font-weight: 600;
}
.vd__cta-primary {
  padding: 4px 10px;
  border-radius: 16px;
  background: #c8553d;
  color: #fff;
}
.vd__cta-secondary {
  padding: 4px 10px;
  border-radius: 16px;
  border: 1px solid #d8cfbd;
}
.vd__hl-removed {
  background: rgba(224, 49, 49, 0.14);
  outline: 1.5px solid #e03131;
  border-radius: 3px;
}
.vd__hl-added {
  background: rgba(47, 158, 68, 0.14);
  outline: 1.5px solid #2f9e44;
  border-radius: 3px;
}
.vd__hl-inline-del {
  position: relative;
  display: inline-block;
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(224, 49, 49, 0.18);
  box-shadow: inset 0 0 0 1px rgba(224, 49, 49, 0.65);
  color: #7c1313;
  white-space: nowrap;
}
.vd__hl-inline-add {
  position: relative;
  display: inline-block;
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(47, 158, 68, 0.18);
  box-shadow: inset 0 0 0 1px rgba(47, 158, 68, 0.65);
  color: #155724;
  white-space: nowrap;
}
.vd__badge {
  position: absolute;
  top: -7px;
  right: -7px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  font-size: 8.5px;
  font-weight: 700;
  line-height: 14px;
  text-align: center;
  color: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
}
.vd__badge--del { background: #e03131; }
.vd__badge--add { background: #2f9e44; }
.vd__promo-slot {
  margin: 0 18px 10px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.vd__spacer {
  width: 100%;
  height: 100%;
  border-radius: 5px;
  border: 1px dashed #d5cfc3;
  background: repeating-linear-gradient(
    -45deg,
    rgba(0, 0, 0, 0.025),
    rgba(0, 0, 0, 0.025) 5px,
    transparent 5px,
    transparent 10px
  );
}
.vd__promo {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 5px;
  background: #edf5ea;
  color: #2c5227;
  font-size: 8.5px;
  font-weight: 600;
}
.vd__garden {
  display: block;
  width: calc(100% - 36px);
  height: 104px;
  margin: 0 18px;
  border-radius: 7px;
}
.vd__section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 12px 18px 6px;
  font-size: 10px;
}
.vd__products {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  padding: 0 18px 12px;
}
.vd__product-card {
  display: flex;
  flex-direction: column;
}
.vd__product-img {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 56px;
  border-radius: 6px;
}
.vd__product-name {
  font-size: 8.5px;
  font-weight: 600;
  margin-top: 4px;
}
.vd__product-price {
  font-size: 8px;
  color: #7a7466;
}
`;

/** Renders either the published ("before") or draft ("after") Fernwood page. */
function MockPage(props: {variant: 'before' | 'after'}) {
  const isBefore = props.variant === 'before';
  const products = PRODUCTS.slice(0, 3);
  return (
    <div className="vd__page">
      <div className="vd__site-nav">
        <span className="vd__site-brand">
          <SproutMark size={11} />
          fernwood market
        </span>
        <span>Produce</span>
        <span>Garden center</span>
        <span>Recipes</span>
        <span className="vd__site-cart">Basket (3)</span>
      </div>
      <div className="vd__hero">
        <div className="vd__eyebrow">{SITE_COPY.eyebrow}</div>
        <div
          className={`vd__title-wrap ${
            isBefore ? 'vd__hl-removed' : 'vd__hl-added'
          }`}
        >
          <span
            className={`vd__badge ${
              isBefore ? 'vd__badge--del' : 'vd__badge--add'
            }`}
          >
            1
          </span>
          <div className="vd__title">
            {isBefore ? 'Fresh from the garden' : SITE_COPY.title}
          </div>
        </div>
        <div className="vd__body">
          Heirloom carrots, candy-striped beets and{' '}
          <span
            className={isBefore ? 'vd__hl-inline-del' : 'vd__hl-inline-add'}
          >
            <span
              className={`vd__badge ${
                isBefore ? 'vd__badge--del' : 'vd__badge--add'
              }`}
              style={{top: '-8px', right: '-8px'}}
            >
              2
            </span>
            {isBefore ? 'crisp' : 'peppery'}
          </span>{' '}
          radishes,{' '}
          <span
            className={isBefore ? 'vd__hl-inline-del' : 'vd__hl-inline-add'}
          >
            {isBefore ? 'picked on Saturdays' : 'pulled this morning'}
          </span>{' '}
          by growers just down the road.
        </div>
        <div className="vd__ctas">
          <span className="vd__cta-primary">{SITE_COPY.primaryCta}</span>
          <span className="vd__cta-secondary">{SITE_COPY.secondaryCta}</span>
        </div>
      </div>
      <div className="vd__promo-slot">
        {isBefore ? (
          <div className="vd__spacer" />
        ) : (
          <div className="vd__promo vd__hl-added">
            <span className="vd__badge vd__badge--add">3</span>
            New: Saturday farmstand pickup opens May 18 — Reserve a box →
          </div>
        )}
      </div>
      <GardenScene className="vd__garden" />
      <div className="vd__section-head">
        <strong>Fresh this week</strong>
        <span style={{fontSize: '8.5px', color: '#c8553d', fontWeight: 600}}>
          See all produce →
        </span>
      </div>
      <div className="vd__products">
        {products.map((product) => (
          <div className="vd__product-card">
            <div
              className="vd__product-img"
              style={{background: VEGGIE_TINTS[product.kind]}}
            >
              <Veggie kind={product.kind} size={36} />
            </div>
            <div className="vd__product-name">{product.name}</div>
            <div className="vd__product-price">{product.price}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Side-by-side visual diff comparing Published vs Draft for a page. */
export default function VisualDiff() {
  return (
    <CmsFrame active="content">
      <style>{VISUAL_DIFF_CSS}</style>
      <div className="vd">
        <div className="vd__top">
          <div className="vd__top-left">
            <span className="vd__tabs">
              <span>Changes</span>
              <span className="active">Visual</span>
              <span>JSON</span>
            </span>
            <span className="vd__docid">Pages/spring-harvest</span>
          </div>
          <span className="vd__ai-btn">
            <IconRobot />
            Summarize with Root AI
          </span>
        </div>

        <div className="vd__toolbar">
          <span className="vd__tabs">
            <span className="active">Side by side</span>
            <span>Swipe</span>
          </span>
          <span className="vd__tabs">
            <span className="active">Desktop</span>
            <span>Tablet</span>
            <span>Mobile</span>
          </span>
          <span className="cms-chip">EN</span>

          <div className="vd__toolbar-right">
            <span className="vd__nav">
              <IconChevronUp />
              1 / 3 changes
              <IconChevronDown />
            </span>
            <span className="vd__tool vd__tool--active">
              <IconHighlight />
            </span>
            <span className="vd__tool vd__tool--active">
              <IconLayoutAlignMiddle />
            </span>
            <span className="vd__tool vd__tool--active">
              <IconLink />
            </span>
            <span className="vd__tool">
              <IconRefresh />
            </span>
          </div>
        </div>

        <div className="vd__grid">
          <div className="vd__pane">
            <div className="vd__pane-header">
              <Badge variant="published">Published</Badge>
              <span className="vd__pane-meta">May 12 by Ada</span>
              <span className="vd__pane-dim">1440×800</span>
            </div>
            <MockPage variant="before" />
          </div>
          <div className="vd__pane">
            <div className="vd__pane-header">
              <Badge variant="draft">Draft</Badge>
              <span className="vd__pane-meta">Saved just now by Kenji</span>
              <span className="vd__pane-dim">1440×800</span>
            </div>
            <MockPage variant="after" />
          </div>
        </div>
      </div>
    </CmsFrame>
  );
}

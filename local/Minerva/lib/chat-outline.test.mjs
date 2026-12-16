import assert from "node:assert/strict";
import test from "node:test";
import { createOutlineHoverIntent, layoutOutlineMarkers, nearestOutlineMarker, outlineContentHeight, outlineDotGeometry, outlineMarkerBounds, outlineMatches, outlineMorphState, outlinePreviewTop, outlineProximity, outlineSnippet, OUTLINE_MIN_GAP } from "./chat-outline.ts";

test("turn previews follow lower-half markers instead of stopping at a fixed percentage", () => {
  assert.equal(outlinePreviewTop(500, 900, 120), 484);
  assert.equal(outlinePreviewTop(700, 900, 120), 684);
});

test("preview placement respects measured height and both rail edges after resizing", () => {
  assert.equal(outlinePreviewTop(880, 900, 120), 772);
  assert.equal(outlinePreviewTop(880, 900, 400), 492);
  assert.equal(outlinePreviewTop(700, 600, 120), 472);
  assert.equal(outlinePreviewTop(0, 900, 120), 8);
  assert.equal(outlinePreviewTop(100, 90, 120), 8);
});

test("a scrolled preview stays anchored to the visible marker rather than its content coordinate", () => {
  assert.equal(outlinePreviewTop(1400, 600, 120, 1000), 384);
  assert.equal(outlinePreviewTop(1550, 600, 120, 1000), 472);
  const markers = layoutOutlineMarkers(200, 600);
  const marker = markers[100];
  const scrollTop = marker.top - 300;
  assert.equal(nearestOutlineMarker(markers, 300 + scrollTop, outlineContentHeight(markers, 600)).first, 100);
});

test("circle-to-capsule geometry never bulges or becomes thicker while opening", () => {
  let previous = outlineDotGeometry(0);
  let previousArea = Math.PI * 25 / 4;
  const maxArea = 24 - (1 - Math.PI / 4) * 4;
  assert.ok(Math.abs(previous.width - 5) < 1e-9 && Math.abs(previous.height - 5) < 1e-9);
  for (let i = 1; i <= 100; i++) {
    const shape = outlineDotGeometry(i / 100);
    const area = shape.width * shape.height - (1 - Math.PI / 4) * shape.height ** 2;
    assert.ok(shape.width >= previous.width && shape.height <= previous.height);
    assert.ok(area >= previousArea - 1e-9 && area <= maxArea + 1e-9);
    previous = shape; previousArea = area;
  }
  assert.ok(Math.abs(previous.width - 12) < 1e-9 && Math.abs(previous.height - 2) < 1e-9);
});

test("dot deformation precedes separation and readable text follows visible endpoints", () => {
  const early = outlineMorphState(.1, 224);
  assert.ok(early.dotPhase > 0);
  assert.equal(early.spread, 0);
  assert.equal(early.titleOpacity, 0);
  assert.equal(early.endOpacity, 0);
  for (const width of [84, 224]) {
    let previousSpread = 0;
    let previousOpacity = 0;
    for (let i = 0; i <= 100; i++) {
      const state = outlineMorphState(i / 100, width);
      assert.ok(state.spread >= previousSpread && state.titleOpacity >= previousOpacity);
      if (state.titleOpacity > .05) assert.equal(state.endOpacity, 1);
      previousSpread = state.spread; previousOpacity = state.titleOpacity;
    }
    const end = outlineMorphState(1, width);
    assert.equal(end.spread, width);
    assert.equal(end.titleOpacity, 1);
    assert.equal(end.endOpacity, 1);
  }
});

test("every pixel between marker centers selects one nearest turn, including former gaps", () => {
  for (const count of [5, 200]) {
    const markers = layoutOutlineMarkers(count, 600);
    const height = outlineContentHeight(markers, 600);
    const bounds = markers.map((_, i) => outlineMarkerBounds(markers, i, height));
    bounds.slice(1).forEach((bound, i) => assert.equal(bound.top, bounds[i].bottom));
    for (let top = markers[0].top; top <= markers.at(-1).top; top++) {
      const nearest = nearestOutlineMarker(markers, top, height);
      assert.ok(nearest);
      assert.ok(Math.abs(nearest.top - top) <= Math.min(...markers.map((marker) => Math.abs(marker.top - top))));
    }
    assert.equal(nearestOutlineMarker(markers, 10, height), null);
    assert.equal(nearestOutlineMarker(markers, markers.at(-1).top + 24, height), null);
  }
  assert.equal(nearestOutlineMarker([], 100, 600), null);
});

function hoverFixture() {
  let now = 0;
  let current = null;
  const tasks = new Set();
  const commits = [];
  const hover = createOutlineHoverIntent((target) => { current = target.id; commits.push(target.id); }, () => current, (callback, delay) => {
    const task = { callback, at: now + delay };
    tasks.add(task);
    return () => tasks.delete(task);
  });
  return { hover, commits, advance(ms) {
    now += ms;
    for (const task of [...tasks]) if (task.at <= now) { tasks.delete(task); task.callback(); }
  } };
}

test("continuous samples in one turn do not postpone the initial preview", () => {
  const { hover, commits, advance } = hoverFixture();
  for (let i = 0; i < 4; i++) { hover.request({ id: "a", top: 54 }); advance(16); }
  assert.deepEqual(commits, []);
  advance(8);
  assert.deepEqual(commits, ["a"]);
});

test("rapid movement keeps only the newest target and switches an open preview within 32ms", () => {
  const { hover, commits, advance } = hoverFixture();
  hover.request({ id: "a", top: 54 }, true);
  hover.request({ id: "b", top: 100 });
  advance(16);
  hover.request({ id: "c", top: 146 });
  advance(31);
  assert.deepEqual(commits, ["a"]);
  advance(1);
  assert.deepEqual(commits, ["a", "c"]);
  hover.request({ id: "b", top: 100 });
  hover.request({ id: "c", top: 146 });
  advance(100);
  assert.deepEqual(commits, ["a", "c"]);
});

test("leaving the outline cancels pending previews and keyboard focus skips the intent delay", () => {
  const { hover, commits, advance } = hoverFixture();
  hover.request({ id: "a", top: 54 });
  hover.cancel(); advance(200);
  assert.deepEqual(commits, []);
  hover.request({ id: "b", top: 100 });
  hover.request({ id: "c", top: 146 }, true);
  advance(200);
  assert.deepEqual(commits, ["c"]);
});

test("proximity peaks under the pointer and smoothly falls off to a single distant dot", () => {
  assert.equal(outlineProximity(100, 100), 1);
  const strengths = [0, 26, 46, 92, 110, 150].map((distance) => outlineProximity(100 + distance, 100));
  strengths.slice(1).forEach((strength, i) => assert.ok(strength <= strengths[i]));
  assert.equal(strengths.at(-2), 0);
  assert.equal(strengths.at(-1), 0);
  assert.equal(outlineProximity(54, 100), outlineProximity(146, 100));
  assert.equal(outlineProximity(100, null), 0);
});

test("short histories have one marker per turn and reserve room for the directory button", () => {
  const markers = layoutOutlineMarkers(5, 600);
  assert.equal(markers.length, 5);
  assert.ok(markers[0].top >= 50);
  assert.deepEqual(markers.map((m) => [m.first, m.last]), [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]]);
});

test("spacing compresses to the threshold before vertical scrolling begins", () => {
  const sparse = layoutOutlineMarkers(5, 600);
  const fitting = layoutOutlineMarkers(21, 600);
  const overflow = layoutOutlineMarkers(22, 600);
  assert.equal(sparse[1].top - sparse[0].top, 46);
  assert.ok(fitting[1].top - fitting[0].top < 46);
  assert.ok(fitting[1].top - fitting[0].top >= OUTLINE_MIN_GAP);
  assert.equal(outlineContentHeight(fitting, 600), 600);
  assert.equal(overflow[1].top - overflow[0].top, OUTLINE_MIN_GAP);
  assert.ok(outlineContentHeight(overflow, 600) > 600);
});

test("dense histories retain one ordered, individually selectable marker per turn", () => {
  for (const count of [100, 500, 10000]) {
    const markers = layoutOutlineMarkers(count, 600);
    assert.equal(markers.length, count);
    markers.forEach((marker, index) => assert.equal(marker.first === index && marker.last === index, true));
    markers.slice(1).forEach((m, i) => assert.equal(m.top - markers[i].top, OUTLINE_MIN_GAP));
    assert.ok(outlineContentHeight(markers, 600) > 600);
  }
});

test("empty and short containers remain safe", () => {
  assert.deepEqual(layoutOutlineMarkers(0, 600), []);
  assert.deepEqual(layoutOutlineMarkers(10, 0), []);
  const small = layoutOutlineMarkers(100, 60);
  assert.equal(small.length, 100);
  assert.equal(small[0].last, 0);
  assert.equal(small.at(-1).last, 99);
});

test("search matches multiple terms in either language and snippets expose the matching body", () => {
  assert.equal(outlineMatches("GitHub 的规则集支持 Evaluate", "github Evaluate"), true);
  assert.equal(outlineMatches("今天天气如何", "天气 上海"), false);
  assert.equal(outlineMatches("anything", "  "), true);
  const snippet = outlineSnippet("prefix ".repeat(30) + "**目标关键字** 是正文内容", "关键字", 60);
  assert.match(snippet, /关键字/);
  assert.doesNotMatch(snippet, /\*\*/);
  assert.ok(snippet.length <= 62);
});

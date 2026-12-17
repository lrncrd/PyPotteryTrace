// node tests/prospect_geometry.test.js (run by test_prospect_geometry.py)
const assert = require('node:assert');
const path = require('node:path');
globalThis.window = {};
require(path.join(__dirname, '../interactive_app/static/js/prospect/prospect-geometry.js'));
const G = window.ProspectGeometry;
const P = (x, y) => ({ x, y });

// A square 0..100; a line traced from the top side (x=70) to the right side (y=30) cuts off the top-right corner
const square = [P(0, 0), P(100, 0), P(100, 100), P(0, 100)];
const ring = G.fractureRing(square, [P(70, -2), P(72, 20), P(80, 28), P(103, 30)]);
assert.ok(G.pointInPolygon(95, 5, ring), 'the corner is the fracture');
assert.ok(!G.pointInPolygon(50, 50, ring), 'the rest of the square is not');
assert.ok(ring.some(q => q.x === 100 && q.y === 0), 'closed along the outline, through its corner');
assert.deepStrictEqual(ring[0], P(70, 0));
// the same line traced the other way round gives the same piece
const back = G.fractureRing(square, [P(103, 30), P(80, 28), P(72, 20), P(70, -2)]);
assert.ok(Math.abs(G.polygonArea(back) - G.polygonArea(ring)) < 1e-6);
// both ends on one side of the outline: only the bite between them
const bite = G.fractureRing(square, [P(20, 0), P(30, 15), P(40, 0)]);
assert.ok(G.polygonArea(bite) < 200 && !bite.some(q => q.y === 100));

// cutLine: a line drawn from outside across the corner keeps only its part inside, between the two crossings
const cut = G.cutLine(square, [P(60, -20), P(70, 10), P(90, 30), P(120, 40)], 2);
assert.strictEqual(cut.length, 4);
assert.ok(Math.abs(cut[0].y) < 1e-9 && Math.abs(cut[0].x - 200 / 3) < 1e-9, 'enters through the top side');
assert.ok(Math.abs(cut[3].x - 100) < 1e-9, 'leaves through the right side');
const corner = G.fractureRing(square, cut);
assert.ok(G.pointInPolygon(95, 5, corner) && !G.pointInPolygon(50, 50, corner));
// ends that stop just short of the outline count as on it; a line that never reaches it cuts nothing
assert.ok(G.cutLine(square, [P(20, 1), P(30, 15), P(40, 1)], 2));
assert.strictEqual(G.cutLine(square, [P(20, 20), P(40, 40)], 2), null);

// levelTop: what rises above the rim is cut, what stops just below it is raised to it
const top = G.levelTop([P(0, 8), P(50, -5), P(100, 2), P(100, 100), P(0, 100)], 0, 3);
assert.ok(top.every(q => q.y >= 0));
assert.ok(top.filter(q => q.y === 0).length >= 3);
assert.ok(top.some(q => q.x === 0 && q.y === 8), 'a point well below the rim stays');
console.log('ok');

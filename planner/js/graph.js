// Prerequisite graph (vis-network). Positions are computed here, not by physics:
// one row per semester, ordered so courses sit near their prerequisites.
import { CATEGORIES, DEFAULT_COLOR, SEMESTER_LEVEL_OFFSET } from '../../shared/js/constants.js';

const NODE_WIDTH = 200;
const COLUMN = NODE_WIDTH + 24;
const ROW_HEIGHT = 120;
const ORDERING_PASSES = 6;

let network;
const nodes = new vis.DataSet();
const edges = new vis.DataSet();

const OPTIONS = {
    layout: { hierarchical: false },
    physics: false,
    nodes: {
        shape: 'box',
        margin: 12,
        widthConstraint: { minimum: 150, maximum: NODE_WIDTH },
        heightConstraint: { minimum: 60 },
        shapeProperties: { borderRadius: 3 },
        borderWidth: 1,
        shadow: { enabled: true, color: 'rgba(0,0,0,0.3)', size: 4, x: 2, y: 2 },
        font: { size: 14, color: '#ffffff', face: 'Tahoma, Verdana, sans-serif', multi: 'html', bold: { color: '#ffffff' } },
    },
    edges: {
        arrows: 'to',
        width: 1.5,
        color: { color: '#8a8a8a', highlight: '#e91c24', hover: '#e91c24' },
        smooth: { enabled: true, type: 'cubicBezier', forceDirection: 'vertical', roundness: 0.15 },
    },
    interaction: { hover: true, dragNodes: false, dragView: true, zoomView: true },
};

export function initGraph(container, onSelectCourse) {
    network = new vis.Network(container, { nodes, edges }, OPTIONS);
    network.on('click', ({ nodes: clicked }) => {
        const id = clicked[0];
        if (id && !String(id).startsWith('year-')) onSelectCourse(id);
    });
}

const levelOf = course => parseInt(course.year, 10) + (SEMESTER_LEVEL_OFFSET[course.semester] ?? 0.9);
const average = values => values.reduce((sum, v) => sum + v, 0) / values.length;

/** code -> {x, y}. Barycentric ordering: alternate passes sort each row by the
 *  mean position of its prerequisites (downward) and dependents (upward). */
function computePositions(courses) {
    const inPlan = new Set(courses.map(c => c.code));
    const parents = new Map(courses.map(c => [c.code, c.prereqs.filter(p => inPlan.has(p))]));
    const children = new Map(courses.map(c => [c.code, []]));
    for (const [code, prereqs] of parents) prereqs.forEach(p => children.get(p).push(code));

    const levels = [...new Set(courses.map(levelOf))].sort((a, b) => a - b);
    const rows = levels.map(level => courses.filter(c => levelOf(c) === level).map(c => c.code).sort());
    const x = new Map();
    const placeRow = row => row.forEach((code, i) => x.set(code, i - (row.length - 1) / 2));
    rows.forEach(placeRow);

    const sortRow = (row, neighbours) => {
        const key = new Map(row.map(code => {
            const placed = neighbours.get(code).filter(n => x.has(n)).map(n => x.get(n));
            return [code, placed.length ? average(placed) : x.get(code)];
        }));
        row.sort((a, b) => key.get(a) - key.get(b));
        placeRow(row);
    };
    for (let pass = 0; pass < ORDERING_PASSES; pass++) {
        if (pass % 2 === 0) rows.forEach(row => sortRow(row, parents));
        else [...rows].reverse().forEach(row => sortRow(row, children));
    }

    const positions = new Map();
    rows.forEach((row, rowIndex) => row.forEach(code => {
        positions.set(code, { x: x.get(code) * COLUMN, y: rowIndex * ROW_HEIGHT, level: levels[rowIndex] });
    }));
    return positions;
}

const nodeColor = color => ({
    background: color,
    border: '#000000',
    highlight: { background: color, border: '#ffcc00' },
    hover: { background: color, border: '#ffcc00' },
});

function courseLabel(course) {
    const name = course.name.length > 25 ? `${course.name.slice(0, 22)}...` : course.name;
    return `<b>${course.completed ? '✓ ' : ''}${course.code}</b>\n${name}`;
}

export function renderGraph(courses) {
    const positions = computePositions(courses);
    const widest = Math.max(0, ...[...positions.values()].map(p => Math.abs(p.x)));

    const courseNodes = courses.map(course => ({
        id: course.code,
        label: courseLabel(course),
        color: nodeColor(CATEGORIES[course.category]?.color ?? DEFAULT_COLOR),
        ...positions.get(course.code),
        fixed: true,
    }));

    // One label per year, beside that year's first semester row.
    const yearNodes = [];
    for (const year of new Set(courses.map(c => parseInt(c.year, 10)))) {
        const firstRow = Math.min(...[...positions.values()].filter(p => Math.floor(p.level) === year).map(p => p.y));
        yearNodes.push({
            id: `year-${year}`,
            label: `Year ${year}`,
            shape: 'text',
            x: -widest - COLUMN,
            y: firstRow,
            fixed: true,
            font: { size: 20, color: '#a50f15', face: 'Trebuchet MS, Tahoma, sans-serif', bold: true },
        });
    }

    const wantedNodes = [...courseNodes, ...yearNodes];
    const nodeIds = new Set(wantedNodes.map(n => n.id));
    nodes.remove(nodes.getIds().filter(id => !nodeIds.has(id)));
    nodes.update(wantedNodes);

    const inPlan = new Set(courses.map(c => c.code));
    const wantedEdges = courses.flatMap(course => course.prereqs
        .filter(prereq => inPlan.has(prereq))
        .map(prereq => ({ id: `${prereq}->${course.code}`, from: prereq, to: course.code })));
    const edgeIds = new Set(wantedEdges.map(e => e.id));
    edges.remove(edges.getIds().filter(id => !edgeIds.has(id)));
    edges.update(wantedEdges);

    fitGraph(false);
}

export function fitGraph(animate = true) {
    if (!network) return;
    network.redraw();
    network.fit(animate ? { animation: { duration: 500, easingFunction: 'easeInOutQuad' } } : undefined);
}

export function toggleFullscreen(element) {
    if (document.fullscreenElement) document.exitFullscreen();
    else element.requestFullscreen?.().catch(() => {});
}

document.addEventListener('fullscreenchange', () => setTimeout(() => fitGraph(false), 300));

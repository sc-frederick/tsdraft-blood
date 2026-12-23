// The reference uses one array wherever two parts of a picture meet, such as an
// arrowhead's tip and the end of its line. JSON gives each part its own, so this
// joins them again. Where a dimension has no length, more of them can be one.
const equal = (a, b) => Object.is(a[0], b[0]) && Object.is(a[1], b[1]);
const alike = (a, b) => equal(a[0], b[0]) && equal(a[1], b[1]);

// Makes an end of a line the given point where it is that point.
function join(line, end, point) {
  if (line && point && equal(line[end], point)) line[end] = point;
}

// Each line starts where the one before it ends.
function chain(lines) {
  for (let i = 1; i < lines.length; i++) join(lines[i], 0, lines[i - 1][1]);
}

function joinTip(picture, i, tip) {
  const entity = picture.arrowheadEntities[i];

  if (entity?.kind === "solid") entity.corners[2] = picture.arrowheads[i][0] = tip;
  else if (entity) entity.at = tip;
}

function joinRadial(picture, jogged) {
  const { dimensionLine, dimensionLines: lines } = picture;
  const [center, point] = dimensionLine;
  joinTip(picture, 0, point);

  if (jogged) {
    chain(lines.slice(0, 3));

    // A level text breaks the last stretch, which is then drawn from the text.
    if (lines.length === 4) join(lines[2], 1, lines[1][1]);
  } else if (lines.length > 1) {
    // The line through the circle comes after the one to the text, or its elbow.
    const across = lines.findLastIndex((line) => equal(line[1], point));
    chain(lines.slice(0, across));
    lines[across][1] = point;
    join(lines[across], 0, center);
    joinTip(picture, 1, lines[across][0]);
  }
}

function joinLinear(picture, placed) {
  const { arrowheadEntities: entities, dimensionLine, dimensionLines: lines, leader } = picture;
  const [start, end] = dimensionLine;
  const ticks = entities[0]?.kind === "insert";
  const tips = entities.map((entity) => (ticks ? entity.at : entity.corners[2]));

  if (placed) {
    if (ticks) join(lines.at(-1), 1, tips[1]);

    for (const tip of tips) join(leader[0], 1, tip);
  } else if (lines.length === 1 && alike(lines[0], dimensionLine)) lines[0] = dimensionLine;
  else if (equal(lines[0][1], start)) {
    // Outward marks have a short line outside each end, and then the line between them.
    lines[0][1] = start;
    join(lines[1], 1, end);

    for (const line of lines.slice(2)) {
      tips.forEach((tip) => join(line, 0, tip));
      join(line, 1, tips[1]);
    }
  } else {
    join(lines[0], 0, start);
    join(lines[0], 1, end);
    join(lines[1], 0, end);

    if (ticks) join(lines[0], 1, tips[1]);
  }

  // A leader draws the line between outward marks a second time.
  if (lines.length > 1 && alike(lines.at(-2), lines.at(-1))) lines[lines.length - 1] = lines.at(-2);
}

export function joinPoints(picture, dimension) {
  const { below, dimensionArcs: arcs, dimensionLine, extensionLines, label, leader } = picture;

  if (below) below.label.direction = label.direction;

  if (equal(picture.textPoint, picture.textMiddle)) picture.textPoint = picture.textMiddle;
  chain(leader);

  picture.arrowheadEntities.forEach((entity, i) => {
    if (entity.kind === "solid") joinTip(picture, i, entity.corners[2]);
  });

  switch (dimension.kind) {
    case "angular-dimension":
    case "arc-length-dimension":
      for (const arc of arcs) if (equal(arc.center, arcs[0].center)) arc.center = arcs[0].center;
      break;
    case "ordinate-dimension":
      chain(extensionLines);
      dimensionLine.splice(0, 2, ...extensionLines.at(-1));
      break;
    case "linear-dimension":
    case "aligned-dimension":
      joinLinear(picture, dimension.textAt !== undefined);
      break;
    default:
      joinRadial(picture, dimension.kind === "jogged-radius-dimension");
  }

  return picture;
}

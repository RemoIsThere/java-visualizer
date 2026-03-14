/**
 * visualizer.js — Java Memory Visualizer DOM Renderer
 * Renders a snapshot state into the Stack and Heap panes,
 * then overlays SVG reference arrows connecting the two.
 */

"use strict";

// ── Module State ──────────────────────────────────────────────────────────────

let _prevState = null;

// ── Main Render Entry ─────────────────────────────────────────────────────────

/**
 * Render a JVM state snapshot into the DOM.
 * @param {Object} state    - A snapshot from engine.executeCode()
 * @param {string[]} lines  - The code lines array (for highlight positioning)
 */
function renderState(state, lines) {
  renderStack(state.stack, state.heap);
  renderHeap(state.heap, state.stack);

  // Wait for layout then draw arrows
  requestAnimationFrame(() => {
    renderArrows(state.stack, state.heap);
  });

  _prevState = state;
}

// ── Stack Renderer ────────────────────────────────────────────────────────────

function renderStack(stack, heap) {
  const container = document.getElementById("stack-container");
  const empty = document.getElementById("stack-empty");

  if (!stack || stack.length === 0) {
    container.innerHTML = "";
    if (empty) container.appendChild(empty);
    empty && (empty.style.display = "flex");
    return;
  }

  empty && (empty.style.display = "none");

  // Build the new HTML (frames rendered bottom→top because of flex-direction:column-reverse)
  container.innerHTML = "";

  stack.forEach((frame, frameIdx) => {
    const isActive = frameIdx === stack.length - 1;
    const frameEl = document.createElement("div");
    frameEl.className = `stack-frame${isActive ? " active" : ""}`;
    frameEl.id = `stack-frame-${frame.id}`;
    frameEl.style.animationDelay = `${frameIdx * 40}ms`;

    const vars = Object.values(frame.variables);
    const varRows = vars.map((v, vi) => buildVarRow(v, vi)).join("");

    frameEl.innerHTML = `
      <div class="stack-frame-header">
        <span class="stack-frame-name">${escHtml(frame.name)}</span>
        <span class="stack-frame-depth">Frame ${frame.depth + 1}</span>
      </div>
      <div class="stack-frame-vars" id="frame-vars-${frame.id}">
        ${vars.length ? varRows : '<span style="color:var(--text-muted);font-size:0.75rem;padding:4px 8px">— empty frame —</span>'}
      </div>
    `;
    container.appendChild(frameEl);
  });
}

function buildVarRow(v, delayIdx) {
  const typeClass = getTypeClass(v);
  const valDisplay = formatValue(v);
  const valClass = v.heapRef
    ? "is-ref"
    : v.value === "null" || v.value === null
      ? "is-null"
      : "";

  return `
    <div class="var-row" id="var-${sanitizeId(v.name)}" style="animation-delay:${delayIdx * 30}ms" data-var="${escHtml(v.name)}" data-heap-ref="${v.heapRef || ""}">
      <span class="var-type ${typeClass}">${escHtml(v.typeName)}</span>
      <span class="var-name">${escHtml(v.name)}</span>
      <span class="var-value ${valClass}">${valDisplay}</span>
    </div>
  `;
}

function getTypeClass(v) {
  if (v.kind === "primitive") return `type-${v.typeName.toLowerCase()}`;
  if (v.kind === "string") return "type-string";
  if (v.value === "null" || v.heapRef === null) return "type-null";
  return "type-ref";
}

function formatValue(v) {
  if (v.heapRef) return `@${v.heapRef}`;
  if (v.value === null || v.value === "null")
    return '<span style="color:var(--color-null);font-style:italic">null</span>';
  if (typeof v.value === "string")
    return `<span style="color:var(--color-string)">"${escHtml(v.value)}"</span>`;
  if (typeof v.value === "boolean")
    return `<span style="color:var(--color-ref)">${v.value}</span>`;
  return `<span style="color:var(--color-prim)">${escHtml(String(v.value))}</span>`;
}

// ── Heap Renderer ─────────────────────────────────────────────────────────────

function renderHeap(heap, stack) {
  const container = document.getElementById("heap-container");
  const empty = document.getElementById("heap-empty");

  const entries = Object.values(heap);
  if (!entries.length) {
    container.innerHTML = "";
    if (empty) container.appendChild(empty);
    empty && (empty.style.display = "flex");
    return;
  }

  empty && (empty.style.display = "none");

  // Determine which heap ids are currently referenced
  const referenced = new Set();
  (stack || []).forEach((frame) => {
    Object.values(frame.variables).forEach((v) => {
      if (v.heapRef) referenced.add(v.heapRef);
    });
  });

  container.innerHTML = "";

  entries.forEach((obj, i) => {
    const isRef = referenced.has(obj.id);
    const isDeref = !isRef;
    const typeClass = obj.isString ? "type-string" : "";

    const card = document.createElement("div");
    card.className = [
      "heap-object",
      typeClass,
      isRef ? "referenced" : "dereferenced",
    ]
      .filter(Boolean)
      .join(" ");
    card.id = `heap-obj-${obj.id}`;
    card.style.animationDelay = `${i * 50}ms`;

    const fieldsHtml = buildFieldsHtml(obj);

    card.innerHTML = `
      <div class="heap-obj-header">
        <span class="heap-obj-type">${escHtml(obj.className)}</span>
        <span class="heap-obj-addr">id:${obj.id}</span>
      </div>
      <div class="heap-obj-fields">
        ${fieldsHtml}
        ${!isRef ? `<div class="heap-field" style="margin-top:3px"><span class="heap-field-name" style="color:var(--color-null);font-size:0.68rem">⚠ unreachable</span></div>` : ""}
      </div>
    `;

    container.appendChild(card);
  });
}

function buildFieldsHtml(obj) {
  if (!obj.fields) return "";
  return Object.entries(obj.fields)
    .map(([key, val]) => {
      const valClass = getFieldValueClass(val);
      const display = formatFieldValue(val);
      return `<div class="heap-field">
      <span class="heap-field-name">${escHtml(String(key))}</span>
      <span class="heap-field-value ${valClass}">${display}</span>
    </div>`;
    })
    .join("");
}

function getFieldValueClass(val) {
  if (val === null || val === "null") return "val-null";
  if (typeof val === "string" && val.startsWith('"')) return "val-string";
  if (typeof val === "number") return "val-num";
  if (typeof val === "boolean") return "val-bool";
  return "";
}

function formatFieldValue(val) {
  if (val === null || val === "null") return "<em>null</em>";
  const s = escHtml(String(val));
  if (typeof val === "string" && val.startsWith('"')) return s;
  return s;
}

// ── Arrow Renderer ────────────────────────────────────────────────────────────

function renderArrows(stack, heap) {
  const svg = document.getElementById("arrows-svg");
  if (!svg) return;
  svg.innerHTML = `
    <defs>
      <marker id="arrowhead" markerWidth="8" markerHeight="6" refX="6" refY="3" orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill="var(--color-ref)" />
      </marker>
      <marker id="arrowhead-null" markerWidth="8" markerHeight="6" refX="6" refY="3" orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill="var(--color-null)" />
      </marker>
    </defs>
  `;

  if (!stack || !heap) return;

  const overlay = document.getElementById("arrow-overlay");
  const overlayRect = overlay.getBoundingClientRect();

  stack.forEach((frame) => {
    Object.values(frame.variables).forEach((v) => {
      const varEl = document.getElementById(`var-${sanitizeId(v.name)}`);
      if (!varEl) return;

      if (v.heapRef && heap[v.heapRef]) {
        // Draw reference arrow to heap object
        const heapEl = document.getElementById(`heap-obj-${v.heapRef}`);
        if (!heapEl) return;

        drawArrow(svg, overlayRect, varEl, heapEl, false);
      } else if (
        (v.value === "null" || v.heapRef === null) &&
        v.kind === "reference"
      ) {
        // Draw a short null indicator
        drawNullIndicator(svg, overlayRect, varEl);
      }
    });
  });
}

function drawArrow(svg, overlayRect, fromEl, toEl, isNull) {
  const fromRect = fromEl.getBoundingClientRect();
  const toRect = toEl.getBoundingClientRect();

  const x1 = fromRect.right - overlayRect.left;
  const y1 = fromRect.top - overlayRect.top + fromRect.height / 2;
  const x2 = toRect.left - overlayRect.left;
  const y2 = toRect.top - overlayRect.top + toRect.height / 2;

  // Bezier control points
  const dx = Math.abs(x2 - x1);
  const cx1 = x1 + Math.min(dx * 0.5, 80);
  const cx2 = x2 - Math.min(dx * 0.5, 80);

  const totalLen = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2) * 1.5;

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`,
  );
  path.setAttribute("class", `ref-arrow${isNull ? " null-arrow" : ""}`);
  path.setAttribute("stroke-dasharray", totalLen);
  path.setAttribute("stroke-dashoffset", totalLen);
  path.setAttribute(
    "marker-end",
    isNull ? "url(#arrowhead-null)" : "url(#arrowhead)",
  );
  path.style.animation = `drawLine 500ms ease forwards`;

  svg.appendChild(path);
}

function drawNullIndicator(svg, overlayRect, fromEl) {
  const fromRect = fromEl.getBoundingClientRect();
  const x1 = fromRect.right - overlayRect.left;
  const y1 = fromRect.top - overlayRect.top + fromRect.height / 2;
  const x2 = x1 + 40;

  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("x1", x1);
  line.setAttribute("y1", y1);
  line.setAttribute("x2", x2);
  line.setAttribute("y2", y1);
  line.setAttribute("stroke", "var(--color-null)");
  line.setAttribute("stroke-width", "1.5");
  line.setAttribute("stroke-dasharray", "4 3");
  line.setAttribute("opacity", "0.7");

  const cross = document.createElementNS("http://www.w3.org/2000/svg", "text");
  cross.setAttribute("x", x2 + 4);
  cross.setAttribute("y", y1 + 4);
  cross.setAttribute("fill", "var(--color-null)");
  cross.setAttribute("font-size", "11");
  cross.setAttribute("font-family", "JetBrains Mono, monospace");
  cross.setAttribute("opacity", "0.8");
  cross.textContent = "∅";

  svg.appendChild(line);
  svg.appendChild(cross);
}

// ── Code Highlight ────────────────────────────────────────────────────────────

function updateCodeHighlight(lineIndex, lines) {
  const textarea = document.getElementById("code-editor");
  const highlight = document.getElementById("execution-highlight");
  const lineNums = document.getElementById("line-numbers");

  // Remove active class from all line numbers
  document
    .querySelectorAll(".ln")
    .forEach((el) => el.classList.remove("active"));

  if (lineIndex < 0 || lineIndex >= lines.length) {
    highlight.classList.remove("visible");
    return;
  }

  // Compute pixel offset for the highlighted line
  const lineHeightPx = parseFloat(getComputedStyle(textarea).lineHeight);
  const paddingTop = parseFloat(getComputedStyle(textarea).paddingTop);
  const top = paddingTop + lineIndex * lineHeightPx - textarea.scrollTop;

  highlight.style.top = `${top}px`;
  highlight.style.height = `${lineHeightPx}px`;
  highlight.classList.add("visible");

  // Mark the active line number
  const lnEl = document.getElementById(`ln-${lineIndex + 1}`);
  if (lnEl) lnEl.classList.add("active");

  // Auto-scroll textarea to keep the line visible
  const lineTop = paddingTop + lineIndex * lineHeightPx;
  const lineBottom = lineTop + lineHeightPx;
  if (lineBottom > textarea.scrollTop + textarea.clientHeight) {
    textarea.scrollTop = lineBottom - textarea.clientHeight + 20;
  } else if (lineTop < textarea.scrollTop) {
    textarea.scrollTop = lineTop - 20;
  }
}

// ── Line Numbers ──────────────────────────────────────────────────────────────

function updateLineNumbers(code) {
  const container = document.getElementById("line-numbers");
  const lines = code.split("\n");
  container.innerHTML = lines
    .map((_, i) => `<span class="ln" id="ln-${i + 1}">${i + 1}</span>`)
    .join("");
}

// ── NPE Flash ─────────────────────────────────────────────────────────────────

function triggerNPEEffect() {
  const stackPane = document.getElementById("stack-pane");
  if (!stackPane) return;
  stackPane.querySelectorAll(".stack-frame.active").forEach((el) => {
    el.classList.add("npe-highlight");
    setTimeout(() => el.classList.remove("npe-highlight"), 1800);
  });
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function escHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeId(name) {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

// ── Public API ────────────────────────────────────────────────────────────────

window.Visualizer = {
  renderState,
  updateCodeHighlight,
  updateLineNumbers,
  triggerNPEEffect,
};

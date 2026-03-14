/**
 * main.js — Java Memory Visualizer
 * Wires together the engine, visualizer, and UI controls.
 */

"use strict";

// ── Example snippets ──────────────────────────────────────────────────────────

const EXAMPLES = [
  {
    label: "Primitives & Strings",
    code: `// ----- Primitives & Strings -----
int age = 25;
double salary = 75000.50;
boolean isActive = true;
String name = "Alice";
String city = "Wonderland";
age = 26;
`,
  },
  {
    label: "Object on Heap",
    code: `// ----- Object on the Heap -----
int counter = 0;
Person p = new Person();
String label = "Employee";
counter = 1;
`,
  },
  {
    label: "NullPointerException",
    code: `// ----- NullPointerException Demo -----
String message = "Hello";
Person p = new Person();
message = null;
p = null;
p.name = "Bob";
`,
  },
  {
    label: "Multiple References",
    code: `// ----- Shared Reference -----
Dog rex = new Dog();
Dog buddy = rex;
String tag = "Buddy001";
rex = null;
`,
  },
  {
    label: "Array Allocation",
    code: `// ----- Array on the Heap -----
int size = 5;
int[] scores = new int[5];
String label = "Scores Array";
`,
  },
  {
    label: "Method Calls",
    code: `// ----- Stack Frames Demo -----
int x = 10;
public int add(int a, int b) {
  int result = a + b;
  return result;
}
String msg = "done";
`,
  },
];

// ── App State ─────────────────────────────────────────────────────────────────

let states = []; // Array of JVM state snapshots
let currentStep = 0;
let codeLines = [];
let exampleIndex = 0;

// ── DOM references ────────────────────────────────────────────────────────────

const editor = document.getElementById("code-editor");
const lineNums = document.getElementById("line-numbers");
const btnRun = document.getElementById("btn-run");
const btnPrev = document.getElementById("btn-prev");
const btnNext = document.getElementById("btn-next");
const btnReset = document.getElementById("btn-reset");
const btnLoadEx = document.getElementById("btn-load-example");
const btnClear = document.getElementById("btn-clear");
const stepCounter = document.getElementById("step-counter");
const currentStepEl = document.getElementById("current-step");
const totalStepsEl = document.getElementById("total-steps");
const statusDot = document.getElementById("status-dot");
const statusMsg = document.getElementById("status-message");
const toast = document.getElementById("toast");

// ── Status Helpers ────────────────────────────────────────────────────────────

function setStatus(msg, type = "ready") {
  statusMsg.textContent = msg;
  statusDot.className = `status-dot ${type}`;
}

let _toastTimer;
function showToast(msg, type = "info") {
  clearTimeout(_toastTimer);
  toast.textContent = msg;
  toast.className = `toast toast-${type} show`;
  _toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}

// ── Step Controls ─────────────────────────────────────────────────────────────

function updateStepUI() {
  const total = Math.max(0, states.length - 1);
  currentStepEl.textContent = currentStep;
  totalStepsEl.textContent = total;

  btnPrev.disabled = currentStep <= 0;
  btnNext.disabled = currentStep >= states.length - 1;
}

function goToStep(step) {
  if (step < 0 || step >= states.length) return;
  currentStep = step;

  const state = states[currentStep];

  // Update code highlight
  Visualizer.updateCodeHighlight(state.lineIndex, codeLines);

  // Render memory
  Visualizer.renderState(state, codeLines);

  // NPE effect
  if (state.isNPE) {
    Visualizer.triggerNPEEffect();
    showToast("⚠️ NullPointerException! Null reference dereferenced.", "error");
    setStatus(state.message, "error");
  } else if (currentStep === states.length - 1) {
    setStatus(state.message, "ready");
  } else {
    setStatus(state.message, "stepping");
  }

  updateStepUI();
}

// ── Run ───────────────────────────────────────────────────────────────────────

function runCode() {
  const code = editor.value.trim();
  if (!code) {
    showToast("Please enter some Java code first.", "error");
    return;
  }

  setStatus("Parsing and executing…", "running");

  try {
    codeLines = editor.value.split("\n");
    states = JVMEngine.executeCode(codeLines);
    currentStep = 0;

    setStatus(
      `Found ${states.length} execution steps. Use Step Forward / Backward.`,
      "ready",
    );
    showToast(
      `✅ ${states.length} steps generated. Press Next to begin stepping.`,
      "success",
    );

    goToStep(0);
    updateStepUI();
  } catch (err) {
    console.error(err);
    setStatus(`Error: ${err.message}`, "error");
    showToast(`Parse error: ${err.message}`, "error");
  }
}

function resetAll() {
  states = [];
  currentStep = 0;
  codeLines = [];

  // Clear visualizer
  document.getElementById("stack-container").innerHTML = "";
  document
    .getElementById("stack-container")
    .appendChild(document.getElementById("stack-empty"));
  document.getElementById("stack-empty").style.display = "flex";

  document.getElementById("heap-container").innerHTML = "";
  document
    .getElementById("heap-container")
    .appendChild(document.getElementById("heap-empty"));
  document.getElementById("heap-empty").style.display = "flex";

  document.getElementById("arrows-svg").innerHTML = `
    <defs>
      <marker id="arrowhead" markerWidth="8" markerHeight="6" refX="6" refY="3" orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill="var(--color-ref)" />
      </marker>
      <marker id="arrowhead-null" markerWidth="8" markerHeight="6" refX="6" refY="3" orient="auto">
        <polygon points="0 0, 8 3, 0 6" fill="var(--color-null)" />
      </marker>
    </defs>
  `;

  const highlight = document.getElementById("execution-highlight");
  highlight.classList.remove("visible");

  updateStepUI();
  setStatus("Reset. Ready to run code.", "ready");
}

// ── Line Numbers Sync ─────────────────────────────────────────────────────────

function syncLineNumbers() {
  Visualizer.updateLineNumbers(editor.value);
  // Sync scroll position
  lineNums.scrollTop = editor.scrollTop;
}

// ── Example Loader ────────────────────────────────────────────────────────────

function loadNextExample() {
  const ex = EXAMPLES[exampleIndex % EXAMPLES.length];
  exampleIndex++;
  editor.value = ex.code;
  syncLineNumbers();
  resetAll();
  showToast(`Loaded example: "${ex.label}"`, "info");
  setStatus(`Example loaded: "${ex.label}" — press Run to visualize.`, "ready");
}

// ── Event Listeners ───────────────────────────────────────────────────────────

btnRun.addEventListener("click", runCode);

btnNext.addEventListener("click", () => goToStep(currentStep + 1));

btnPrev.addEventListener("click", () => goToStep(currentStep - 1));

btnReset.addEventListener("click", () => {
  resetAll();
  showToast("Reset complete.", "info");
});

btnLoadEx.addEventListener("click", loadNextExample);

btnClear.addEventListener("click", () => {
  editor.value = "";
  syncLineNumbers();
  resetAll();
});

editor.addEventListener("input", syncLineNumbers);
editor.addEventListener("scroll", () => {
  lineNums.scrollTop = editor.scrollTop;

  // Re-position the highlight overlay on scroll
  if (states.length && currentStep < states.length) {
    const state = states[currentStep];
    Visualizer.updateCodeHighlight(state.lineIndex, codeLines);
  }
});

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  // Ctrl+Enter — Run
  if (e.ctrlKey && e.key === "Enter") {
    e.preventDefault();
    runCode();
    return;
  }
  // Arrow keys — Step (only when not focused in editor, or Ctrl+Arrow)
  if (!states.length) return;
  if (document.activeElement === editor && !e.ctrlKey) return;

  if (e.key === "ArrowRight" || (e.key === "ArrowRight" && e.ctrlKey)) {
    e.preventDefault();
    goToStep(currentStep + 1);
  } else if (e.key === "ArrowLeft" || (e.key === "ArrowLeft" && e.ctrlKey)) {
    e.preventDefault();
    goToStep(currentStep - 1);
  }
});

// Tab key inside editor
editor.addEventListener("keydown", (e) => {
  if (e.key === "Tab") {
    e.preventDefault();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    editor.value =
      editor.value.substring(0, start) + "    " + editor.value.substring(end);
    editor.selectionStart = editor.selectionEnd = start + 4;
    syncLineNumbers();
  }
});

// Resize observer: re-draw arrows when layout changes
const resizeObserver = new ResizeObserver(() => {
  if (states.length && currentStep < states.length) {
    const state = states[currentStep];
    requestAnimationFrame(() => {
      Visualizer.renderState(state, codeLines);
    });
  }
});
resizeObserver.observe(document.getElementById("arrow-overlay"));

// ── Boot ──────────────────────────────────────────────────────────────────────

(function init() {
  // Load the first example by default
  const defaultExample = EXAMPLES[0];
  editor.value = defaultExample.code;
  syncLineNumbers();
  updateStepUI();
  setStatus("Ready — write some Java code and press Run", "ready");

  // Show keyboard hint after a moment
  setTimeout(() => {
    showToast(
      "💡 Tip: Use Ctrl+Enter to Run, then ← → arrow keys to step through",
      "info",
    );
  }, 800);
})();

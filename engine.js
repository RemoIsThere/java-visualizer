/**
 * engine.js — Java Memory Visualizer Mini-JVM Engine
 * Parses simplified Java code and produces an array of "State" snapshots
 * that represent the stack and heap at each execution step.
 */

"use strict";

// ── Constants ─────────────────────────────────────────────────────────────────

const PRIMITIVE_TYPES = new Set([
  "int",
  "long",
  "float",
  "double",
  "boolean",
  "char",
  "byte",
  "short",
]);
const REFERENCE_TYPES = new Set(["String", "Object", "Array"]);

let _heapIdCounter = 100; // Start heap addresses at 100

// ── Helpers ───────────────────────────────────────────────────────────────────

function freshId() {
  return ++_heapIdCounter;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function inferType(typeName) {
  if (PRIMITIVE_TYPES.has(typeName)) return "primitive";
  if (typeName === "String") return "string";
  return "reference";
}

function parseDefaultValue(type) {
  switch (type) {
    case "int":
    case "long":
    case "byte":
    case "short":
      return 0;
    case "float":
    case "double":
      return 0.0;
    case "boolean":
      return false;
    case "char":
      return "\u0000";
    default:
      return null;
  }
}

// ── Line Parser ───────────────────────────────────────────────────────────────

/**
 * Parse a single Java-like code line into an AST node.
 * Returns an object like { kind, ... } or null for unrecognised lines.
 */
function parseLine(rawLine) {
  const line = rawLine.trim();
  if (
    !line ||
    line.startsWith("//") ||
    line.startsWith("*") ||
    line.startsWith("/*")
  )
    return null;

  // Strip trailing semicolon for easier matching
  const stmt = line.replace(/;$/, "").trim();

  // ── Method open: "public static void main(…) {" or "void foo() {"
  const methodOpen = stmt.match(
    /^(?:(?:public|private|protected|static|final|synchronized)\s+)*(\w+)\s+(\w+)\s*\(([^)]*)\)\s*\{?$/,
  );
  if (methodOpen) {
    const [, returnType, methodName, paramStr] = methodOpen;
    return {
      kind: "method_open",
      returnType,
      methodName,
      paramStr: paramStr.trim(),
    };
  }

  // ── Method close: lone "}"
  if (stmt === "}") return { kind: "method_close" };

  // ── Return statement: "return <expr>"
  const returnStmt = stmt.match(/^return\s+(.+)$/);
  if (returnStmt) return { kind: "return", expr: returnStmt[1].trim() };

  // ── Variable declaration + assignment: "Type name = value"
  const varDecl = stmt.match(
    /^([A-Za-z_][\w.<>[\]]*)\s+([a-zA-Z_]\w*)\s*=\s*(.+)$/,
  );
  if (varDecl) {
    const [, typeName, varName, initExpr] = varDecl;
    return buildVarDecl(typeName, varName, initExpr.trim());
  }

  // ── Variable declaration without value: "Type name"
  const varDeclNoInit = stmt.match(/^([A-Za-z_][\w.<>[\]]*)\s+([a-zA-Z_]\w*)$/);
  if (varDeclNoInit) {
    const [, typeName, varName] = varDeclNoInit;
    return {
      kind: "var_declare",
      typeName,
      varName,
      initValue: parseDefaultValue(typeName),
      initExpr: null,
    };
  }

  // ── Assignment: "name = value" (no type)
  const assign = stmt.match(/^([a-zA-Z_]\w*(?:\.\w+)?)\s*=\s*(.+)$/);
  if (assign) {
    const [, varName, expr] = assign;
    return { kind: "assign", varName, expr: expr.trim() };
  }

  // ── Method call / expression: "obj.method(…)" or "System.out.println(…)"
  const methodCall = stmt.match(/^([a-zA-Z_][\w.]*)\s*\(([^)]*)\)$/);
  if (methodCall) {
    return { kind: "method_call", expr: stmt };
  }

  // ── Unrecognised — treat as a comment/blank step
  return { kind: "unknown", raw: stmt };
}

function buildVarDecl(typeName, varName, initExpr) {
  const kind = "var_declare";

  // String literal: "..."
  if (/^".*"$/.test(initExpr)) {
    const strVal = initExpr.slice(1, -1);
    return {
      kind,
      typeName: "String",
      varName,
      initExpr,
      isString: true,
      strVal,
    };
  }

  // null literal
  if (initExpr === "null") {
    return { kind, typeName, varName, initExpr, isNull: true };
  }

  // new <ClassName>(…)
  const newExpr = initExpr.match(/^new\s+([A-Za-z_]\w*)\s*\(([^)]*)\)$/);
  if (newExpr) {
    const [, className, ctorArgs] = newExpr;
    return {
      kind,
      typeName: className,
      varName,
      initExpr,
      isNew: true,
      className,
      ctorArgs: ctorArgs.trim(),
    };
  }

  // new Type[size]
  const arrayExpr = initExpr.match(/^new\s+([A-Za-z_]\w*)\[(\d+)\]$/);
  if (arrayExpr) {
    const [, elemType, size] = arrayExpr;
    return {
      kind,
      typeName: `${elemType}[]`,
      varName,
      initExpr,
      isArray: true,
      elemType,
      arraySize: parseInt(size),
    };
  }

  // Numeric / boolean literal or a variable reference
  let initValue = initExpr;
  if (/^-?\d+(\.\d+)?[FfLl]?$/.test(initExpr)) initValue = parseFloat(initExpr);
  if (initExpr === "true") initValue = true;
  if (initExpr === "false") initValue = false;

  return { kind, typeName, varName, initExpr, initValue };
}

// ── State Machine ─────────────────────────────────────────────────────────────

/**
 * Execute all lines and return an array of snapshot states.
 * Each state = {
 *   lineIndex: Number,   // 0-based index into codeLines[]
 *   stack: [...],        // array of StackFrame objects
 *   heap:  {...},        // map of heapId → HeapObject
 *   message: String,     // human-readable description of this step
 *   isNPE: Boolean       // true if this step causes a NullPointerException
 * }
 *
 * StackFrame = { id, name, variables: { name → VarEntry } }
 * VarEntry   = { name, typeName, kind: 'primitive'|'string'|'reference', value, heapRef }
 * HeapObject = { id, className, fields: { name → value }, refCount, isString, isArray, elements }
 */
function executeCode(codeLines) {
  _heapIdCounter = 100; // reset addresses on each run

  const states = [];
  const heap = {};
  const callStack = [];

  // Push the implicit main frame
  const mainFrame = { id: 1, name: "main()", variables: {}, depth: 0 };
  callStack.push(mainFrame);

  // Record initial state (before any line is executed)
  states.push(
    buildState(
      -1,
      deepClone(callStack),
      deepClone(heap),
      "Execution begins. main() frame pushed onto the stack.",
    ),
  );

  // Step through each line
  for (let i = 0; i < codeLines.length; i++) {
    const raw = codeLines[i];
    if (!raw.trim() || raw.trim().startsWith("//")) continue;

    const ast = parseLine(raw);
    if (!ast) continue;

    const currentFrame = callStack[callStack.length - 1];
    let message = "";
    let isNPE = false;

    switch (ast.kind) {
      case "method_open": {
        const frame = {
          id: callStack.length + 1,
          name: `${ast.methodName}()`,
          variables: {},
          depth: callStack.length,
        };
        callStack.push(frame);
        message = `Method call: ${ast.methodName}() — new frame pushed onto the Stack.`;
        break;
      }

      case "method_close": {
        if (callStack.length > 1) {
          const popped = callStack.pop();
          message = `Frame for ${popped.name} popped off the Stack (method returned).`;
        } else {
          message = "End of main() — program complete.";
        }
        break;
      }

      case "return": {
        if (callStack.length > 1) {
          const returning = callStack[callStack.length - 1];
          message = `return from ${returning.name} —  frame will be popped.`;
        }
        break;
      }

      case "var_declare": {
        if (ast.isString) {
          // Create a heap object for the string literal
          const hId = freshId();
          heap[hId] = {
            id: hId,
            className: "String",
            isString: true,
            fields: { value: `"${ast.strVal}"` },
            refCount: 1,
          };
          currentFrame.variables[ast.varName] = {
            name: ast.varName,
            typeName: "String",
            kind: "string",
            value: `@${hId}`,
            heapRef: hId,
          };
          message = `String ${ast.varName} = "${ast.strVal}" — object created on the Heap (id: ${hId}), reference stored on the Stack.`;
        } else if (ast.isNull) {
          currentFrame.variables[ast.varName] = {
            name: ast.varName,
            typeName: ast.typeName,
            kind: "reference",
            value: "null",
            heapRef: null,
          };
          message = `${ast.typeName} ${ast.varName} = null — reference variable on the Stack points to nothing.`;
        } else if (ast.isNew) {
          const hId = freshId();
          const fields = buildDefaultFields(ast.className, ast.ctorArgs);
          heap[hId] = {
            id: hId,
            className: ast.className,
            isString: false,
            fields,
            refCount: 1,
          };
          currentFrame.variables[ast.varName] = {
            name: ast.varName,
            typeName: ast.className,
            kind: "reference",
            value: `@${hId}`,
            heapRef: hId,
          };
          message = `new ${ast.className}() — object allocated on the Heap (id: ${hId}). Reference stored in "${ast.varName}" on the Stack.`;
        } else if (ast.isArray) {
          const hId = freshId();
          const elements = Array(ast.arraySize).fill(
            parseDefaultValue(ast.elemType),
          );
          heap[hId] = {
            id: hId,
            className: `${ast.elemType}[]`,
            isArray: true,
            elements,
            fields: elementsToFields(elements),
            refCount: 1,
          };
          currentFrame.variables[ast.varName] = {
            name: ast.varName,
            typeName: `${ast.elemType}[]`,
            kind: "reference",
            value: `@${hId}`,
            heapRef: hId,
          };
          message = `new ${ast.elemType}[${ast.arraySize}] — array allocated on the Heap (id: ${hId}).`;
        } else {
          const kind = PRIMITIVE_TYPES.has(ast.typeName)
            ? "primitive"
            : "reference";
          currentFrame.variables[ast.varName] = {
            name: ast.varName,
            typeName: ast.typeName,
            kind,
            value: ast.initValue,
            heapRef: null,
          };
          message = `${ast.typeName} ${ast.varName} = ${ast.initValue} — primitive stored directly on the Stack.`;
        }
        break;
      }

      case "assign": {
        const target = ast.varName;
        const expr = ast.expr;

        // Find the variable in the current frame or outer frames
        const existing = findVar(callStack, target);

        if (expr === "null") {
          // Decrement refcount of old heap object
          if (existing && existing.heapRef && heap[existing.heapRef]) {
            heap[existing.heapRef].refCount = Math.max(
              0,
              (heap[existing.heapRef].refCount || 1) - 1,
            );
          }
          if (existing) {
            existing.value = "null";
            existing.heapRef = null;
            existing.kind = "reference";
          }
          isNPE = false; // setting to null is fine
          message = `${target} = null — reference cleared. ${target} now points to nothing (potential NullPointerException if dereferenced).`;
        } else if (/^new\s+/.test(expr)) {
          const newExpr = expr.match(/^new\s+([A-Za-z_]\w*)\s*\(([^)]*)\)$/);
          if (newExpr) {
            const [, className, ctorArgs] = newExpr;
            const hId = freshId();
            heap[hId] = {
              id: hId,
              className,
              isString: false,
              fields: buildDefaultFields(className, ctorArgs),
              refCount: 1,
            };
            if (existing) {
              if (existing.heapRef && heap[existing.heapRef]) {
                heap[existing.heapRef].refCount = Math.max(
                  0,
                  (heap[existing.heapRef].refCount || 1) - 1,
                );
              }
              existing.value = `@${hId}`;
              existing.heapRef = hId;
              existing.kind = "reference";
            }
            message = `${target} = new ${className}() — new heap object (id: ${hId}) created, reference updated.`;
          }
        } else if (/^".*"$/.test(expr)) {
          const strVal = expr.slice(1, -1);
          const hId = freshId();
          heap[hId] = {
            id: hId,
            className: "String",
            isString: true,
            fields: { value: `"${strVal}"` },
            refCount: 1,
          };
          if (existing) {
            if (existing.heapRef && heap[existing.heapRef]) {
              heap[existing.heapRef].refCount = Math.max(
                0,
                (heap[existing.heapRef].refCount || 1) - 1,
              );
            }
            existing.value = `@${hId}`;
            existing.heapRef = hId;
            existing.kind = "string";
          }
          message = `${target} = "${strVal}" — String re-assigned to a new heap object (id: ${hId}).`;
        } else {
          // Simple value assignment or variable-to-variable
          const numVal = parseFloat(expr);
          const val = isNaN(numVal)
            ? expr === "true"
              ? true
              : expr === "false"
                ? false
                : expr
            : numVal;

          // Check if it's a variable reference assignment e.g. b = a
          const srcVar = findVar(callStack, expr);
          if (srcVar && srcVar.heapRef) {
            if (existing) {
              if (existing.heapRef && heap[existing.heapRef]) {
                heap[existing.heapRef].refCount = Math.max(
                  0,
                  (heap[existing.heapRef].refCount || 1) - 1,
                );
              }
              existing.value = srcVar.value;
              existing.heapRef = srcVar.heapRef;
              existing.kind = srcVar.kind;
              if (heap[srcVar.heapRef])
                heap[srcVar.heapRef].refCount =
                  (heap[srcVar.heapRef].refCount || 0) + 1;
            }
            message = `${target} = ${expr} — both variables now reference the same heap object (id: ${srcVar.heapRef}).`;
          } else {
            if (existing) {
              existing.value = val;
              existing.heapRef = null;
            }
            message = `${target} = ${val} — value updated on the Stack.`;
          }
        }
        break;
      }

      case "method_call":
        message = `Executing: ${ast.expr}`;
        break;

      case "unknown":
      default:
        message = `Line: ${raw.trim()}`;
        break;
    }

    // Detect NPE: if the line dereferences a null variable
    if (!isNPE) {
      isNPE = detectNPE(ast, callStack);
    }

    if (isNPE) {
      message = `⚠️ NullPointerException! Attempting to use a null reference.`;
    }

    states.push(
      buildState(i, deepClone(callStack), deepClone(heap), message, isNPE),
    );
  }

  // Final state
  states.push(
    buildState(
      codeLines.length,
      deepClone(callStack),
      deepClone(heap),
      "✅ Execution complete.",
    ),
  );

  return states;
}

function buildState(lineIndex, stack, heap, message, isNPE = false) {
  return { lineIndex, stack, heap, message, isNPE };
}

function findVar(callStack, name) {
  for (let i = callStack.length - 1; i >= 0; i--) {
    if (callStack[i].variables[name]) return callStack[i].variables[name];
  }
  return null;
}

function detectNPE(ast, callStack) {
  if (!ast) return false;
  // Check for field-access or method-call on a null variable: "x.something"
  const expr = ast.expr || ast.varName || "";
  if (expr.includes(".")) {
    const rootVar = expr.split(".")[0];
    const v = findVar(callStack, rootVar);
    if (
      v &&
      (v.value === "null" || v.heapRef === null) &&
      v.kind === "reference"
    ) {
      return true;
    }
  }
  return false;
}

function buildDefaultFields(className, ctorArgs) {
  // Heuristic: produce sensible default fields for known class names
  const fields = {};
  const args = ctorArgs
    ? ctorArgs
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean)
    : [];

  const knownClasses = {
    Person: ["name", "age"],
    Student: ["name", "grade", "gpa"],
    Car: ["make", "model", "year"],
    Animal: ["species", "name"],
    Rectangle: ["width", "height"],
    Circle: ["radius"],
    Node: ["value", "next"],
    User: ["username", "email"],
    Account: ["id", "balance"],
    Point: ["x", "y"],
    Dog: ["name", "breed"],
  };

  const fieldNames = knownClasses[className] || ["value"];

  fieldNames.forEach((fname, idx) => {
    fields[fname] =
      args[idx] !== undefined
        ? coerceArg(args[idx])
        : getDefaultForField(fname);
  });

  return fields;
}

function coerceArg(arg) {
  if (/^".*"$/.test(arg)) return arg.slice(1, -1);
  const n = parseFloat(arg);
  if (!isNaN(n)) return n;
  if (arg === "true") return true;
  if (arg === "false") return false;
  return arg;
}

function getDefaultForField(name) {
  if (
    [
      "age",
      "year",
      "balance",
      "gpa",
      "width",
      "height",
      "radius",
      "x",
      "y",
      "value",
      "grade",
    ].includes(name)
  )
    return 0;
  if (["active", "visible", "enabled"].includes(name)) return false;
  if (["next", "prev", "parent"].includes(name)) return null;
  return '""';
}

function elementsToFields(elements) {
  const fields = {};
  elements.forEach((el, i) => {
    fields[`[${i}]`] = el;
  });
  return fields;
}

// ── Public API ────────────────────────────────────────────────────────────────

window.JVMEngine = {
  executeCode,
  parseLine,
};

"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = process.env.CAMPUSSLOT_TEST_SOURCE
  ? Buffer.from(process.env.CAMPUSSLOT_TEST_SOURCE, "base64").toString("utf8")
  : fs.readFileSync(path.join(__dirname, "../campusslot/static/app.js"), "utf8");

function harness() {
  const handlers = {};
  const toast = { hidden: true, textContent: "", classList: { toggle() {} } };
  const requests = [], renders = [];
  const pending = new Promise(() => {}); // Keep initial student bootstrap dormant.
  const context = vm.createContext({
    document: {
      querySelector(selector) { return selector === "#status" ? toast : {}; },
      addEventListener(name, handler) { handlers[name] = handler; },
    },
    window: { addEventListener() {} },
    localStorage: { setItem() {} },
    setTimeout() { return 1; },
    clearTimeout() {},
    fetch(url, options) {
      if (url === "/api/students") return pending;
      return new Promise(resolve => requests.push({ url, options, resolve }));
    },
    renders,
  });
  vm.runInContext(source, context);
  vm.runInContext("render = async () => { renders.push(state.student); };", context);
  function click(dataset) {
    const button = { dataset, disabled: false };
    const promise = handlers.click({ target: { closest: () => button } });
    return { promise, button, request: requests.at(-1) };
  }
  function switchStudent(id) {
    handlers.change({ target: { id: "student-select", value: String(id) } });
  }
  function finish(request, data, ok = true) {
    request.resolve({ ok, json: async () => data });
  }
  return { click, switchStudent, finish, toast, renders };
}

test("booking feedback is visible to the unchanged student", async () => {
  const h = harness(), op = h.click({ book: "4" });
  assert.equal(JSON.parse(op.request.options.body).student_id, 1);
  h.finish(op.request, { reservation: { status: "confirmed" } });
  await op.promise;
  assert.equal(h.toast.hidden, false);
  assert.equal(h.toast.textContent, "Seat confirmed!");
  assert.deepEqual(h.renders, [1]);
});

test("switching students clears previous reservation feedback", async () => {
  const h = harness(), op = h.click({ book: "4" });
  h.finish(op.request, { reservation: { status: "confirmed" } });
  await op.promise;
  h.switchStudent(2);
  assert.equal(h.toast.hidden, true);
});

test("late booking response refreshes the current student without a misleading toast", async () => {
  const h = harness(), op = h.click({ book: "4" });
  h.switchStudent(2);
  h.finish(op.request, { reservation: { status: "waitlisted", queue_position: 3 } });
  await op.promise;
  assert.equal(h.toast.hidden, true);
  assert.deepEqual(h.renders, [2, 2]);
  assert.equal(JSON.parse(op.request.options.body).student_id, 1);
});

test("late cancellation refreshes the new student for possible promotion without stale feedback", async () => {
  const h = harness(), op = h.click({ cancel: "21" });
  h.switchStudent(3);
  h.finish(op.request, { promoted: true });
  await op.promise;
  assert.equal(h.toast.hidden, true);
  assert.deepEqual(h.renders, [3, 3]);
  assert.equal(JSON.parse(op.request.options.body).student_id, 1);
});

test("late failed booking re-enables old button but does not interrupt the new student", async () => {
  const h = harness(), op = h.click({ book: "4" });
  h.switchStudent(2);
  h.finish(op.request, { detail: "This event has already started." }, false);
  await op.promise;
  assert.equal(op.button.disabled, false);
  assert.equal(h.toast.hidden, true);
});

test("a failed booking still reports an error to the current student", async () => {
  const h = harness(), op = h.click({ book: "4" });
  h.finish(op.request, { detail: "This event has already started." }, false);
  await op.promise;
  assert.equal(op.button.disabled, false);
  assert.equal(h.toast.hidden, false);
  assert.equal(h.toast.textContent, "This event has already started.");
});

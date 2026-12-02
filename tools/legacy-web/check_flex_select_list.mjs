// The Flex ComboBox dropdown helper: row window, start row, whole-row scrolling and selection.
import assert from 'node:assert/strict';
import test from 'node:test';

class Node {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.listeners = {};
    this.hidden = false;
    this.classList = { add: name => { this.className = name; } };
    this.attributes = {};
  }
  append(node) { this.children.push(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  dispatchEvent(event) { this.listeners[event.type]?.(event); return true; }
  querySelector() { return null; }
  focus() { this.focused = true; }
  fire(type, detail = {}) { this.listeners[type]({ type, button: 0, preventDefault() {}, target: this, ...detail }); }
}

globalThis.document = { createElement: tag => new Node(tag) };
const { mountFlexSelectList } = await import('../../source-login/flex-select-list.js');

function mount(count, value, options = {}) {
  const select = new Node('select');
  for (let index = 0; index < count; index += 1) {
    const option = new Node('option');
    option.value = String(index);
    option.textContent = `row ${index}`;
    select.append(option);
  }
  select.value = String(value);
  const list = new Node('div');
  mountFlexSelectList(select, list, { x: 24, y: 441, width: 95, ...options });
  return { select, list };
}

const rows = list => list.children.filter(node => node.className === 'flex-combobox-row').map(node => node.dataset.value);

test('opens under the field one row above the selection and shows rowCount rows', () => {
  const { select, list } = mount(78, 3, { rowCount: 10 });
  assert.equal(list.hidden, true);
  select.fire('mousedown');
  assert.equal(list.hidden, false);
  assert.deepEqual([list.style.left, list.style.top, list.style.width, list.style.height], ['24px', '441px', '95px', '202px']);
  assert.deepEqual(rows(list), ['2', '3', '4', '5', '6', '7', '8', '9', '10', '11']);
  assert.equal(list.children.find(node => node.dataset.selected).dataset.value, '3');
  const bar = list.children.at(-1);
  assert.equal(bar.className, 'flex-combobox-bar');
  select.fire('mousedown');
  assert.equal(list.hidden, true);
});

test('short lists have no scroll bar and the first row stays on top', () => {
  const { select, list } = mount(3, 0);
  select.fire('mousedown');
  assert.deepEqual(rows(list), ['0', '1', '2']);
  assert.equal(list.style.height, '62px');
  assert.equal(list.dataset.scrollable, 'false');
  assert.equal(list.children.length, 3);
});

test('arrows and the wheel move whole rows inside the range', () => {
  const { select, list } = mount(10, 0, { rowHeight: 22 });
  select.fire('mousedown');
  const bar = list.children.at(-1);
  const [thumb, up, down] = bar.children;
  assert.deepEqual([thumb.style.height, thumb.style.top], ['39px', '16px']);
  list.listeners.mousedown({ preventDefault() {}, target: down });
  assert.deepEqual(rows(list), ['1', '2', '3', '4', '5']);
  list.listeners.wheel({ preventDefault() {}, deltaY: 120 });
  assert.deepEqual(rows(list), ['4', '5', '6', '7', '8']);
  list.listeners.wheel({ preventDefault() {}, deltaY: 120 });
  assert.deepEqual(rows(list), ['5', '6', '7', '8', '9']);
  assert.equal(list.children.at(-1).children[0].style.top, '55px');
  void up;
});

test('a row click sets the value, fires change once and closes', () => {
  const { select, list } = mount(10, 0);
  let changes = 0;
  select.addEventListener('change', () => { changes += 1; });
  select.fire('mousedown');
  list.listeners.mousedown({ preventDefault() {}, target: list.children[2] });
  assert.deepEqual([select.value, changes, list.hidden], ['2', 1, true]);
  select.fire('mousedown');
  list.listeners.mousedown({ preventDefault() {}, target: list.children.find(node => node.dataset.selected) });
  assert.deepEqual([changes, list.hidden], [1, true]);
});

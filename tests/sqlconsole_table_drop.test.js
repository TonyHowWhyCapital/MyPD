/**
 * @jest-environment jsdom
 */
import { TABLE_DRAG_TYPE, writeTableDrag } from '../src/lib/table_drag';
import { attach, tab } from './sqlconsole_editor_fake';

describe('a drop of table names from the model tree', () => {
  let frames;
  beforeEach(() => {
    frames = [];
    window.requestAnimationFrame = cb => frames.push(cb);
    window.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
  });
  const nextFrame = () => frames.splice(0).forEach(cb => cb && cb());

  // a stand-in for the DataTransfer of a browser: types and data by type
  const transfer = (data = {}) => ({
    data: { ...data },
    get types() { return Object.keys(this.data); },
    setData(type, value) { this.data[type] = value; },
    getData(type) { return this.data[type] || ''; },
  });
  const tableDrag = (...names) => {
    const dt = transfer();
    writeTableDrag(dt, names);
    return dt;
  };
  const fire = (editor, type, dataTransfer, at = { x: 0, y: 0 }) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer, clientX: at.x, clientY: at.y });
    editor.container.dispatchEvent(e);
    return e;
  };
  const carets = editor => editor.container.querySelectorAll('.chiner-sqlconsole-drop-caret');

  test('while it is over the editor a mark shows where the names will land', () => {
    const { editor } = attach('select 1;\nselect * from ');
    const e = fire(editor, 'dragenter', tableDrag('a'), { x: 4, y: 1 });
    expect(e.defaultPrevented).toBe(true);
    expect(carets(editor)).toHaveLength(1);
    nextFrame();
    const caret = carets(editor)[0];
    expect(caret.style.left).toBe('140px');
    expect(caret.style.top).toBe('70px');
    expect(caret.style.height).toBe('20px');
    const over = fire(editor, 'dragover', tableDrag('a'), { x: 7, y: 0 });
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('copy');
    nextFrame();
    expect(carets(editor)).toHaveLength(1);
    expect(caret.style.left).toBe('170px');
    expect(caret.style.top).toBe('50px');
  });

  test('the mark moves at most once for each animation frame', () => {
    const { editor } = attach('select * from ');
    fire(editor, 'dragenter', tableDrag('a'), { x: 1, y: 0 });
    nextFrame();
    editor.renderer.screenToTextCoordinates.mockClear();
    [2, 3, 4, 5].forEach(x => fire(editor, 'dragover', tableDrag('a'), { x, y: 0 }));
    expect(frames.filter(Boolean)).toHaveLength(1);
    nextFrame();
    expect(editor.renderer.screenToTextCoordinates).toHaveBeenCalledTimes(1);
    expect(editor.renderer.screenToTextCoordinates).toHaveBeenCalledWith(5, 0);
  });

  test('the editor\'s own caret and selection are not moved by the drag', () => {
    const { editor } = attach('select * from |where x');
    const before = editor.text();
    fire(editor, 'dragenter', tableDrag('a'), { x: 2, y: 0 });
    fire(editor, 'dragover', tableDrag('a'), { x: 3, y: 0 });
    nextFrame();
    expect(editor.text()).toBe(before);
    expect(editor.focus).not.toHaveBeenCalled();
  });

  test('another drag is left alone: not accepted, no mark, nothing written', () => {
    const { editor } = attach('select * from ');
    const plain = transfer({ 'text/plain': 'orders' });
    ['dragenter', 'dragover', 'drop'].forEach((type) => {
      expect(fire(editor, type, plain).defaultPrevented).toBe(false);
    });
    expect(carets(editor)).toHaveLength(0);
    expect(editor.text()).toBe('select * from |');
    expect(fire(editor, 'dragover', { types: ['Files'] }).defaultPrevented).toBe(false);
    expect(fire(editor, 'drop', undefined).defaultPrevented).toBe(false);
  });

  test('a read-only editor takes nothing', () => {
    const { editor } = attach('select * from ');
    editor.readOnly = true;
    ['dragenter', 'dragover', 'drop'].forEach((type) => {
      expect(fire(editor, type, tableDrag('a')).defaultPrevented).toBe(false);
    });
    expect(carets(editor)).toHaveLength(0);
    expect(editor.text()).toBe('select * from |');
  });

  test('the mark goes when the drag leaves the editor, not when it moves between its elements', () => {
    const { editor } = attach('select * from ');
    const dt = tableDrag('a');
    fire(editor, 'dragenter', dt);
    fire(editor, 'dragenter', dt);
    fire(editor, 'dragleave', dt);
    expect(carets(editor)).toHaveLength(1);
    fire(editor, 'dragleave', dt);
    expect(carets(editor)).toHaveLength(0);
    fire(editor, 'dragenter', dt);
    expect(carets(editor)).toHaveLength(1);
  });

  test('a leave of another drag does not take the mark away', () => {
    const { editor } = attach('select * from ');
    fire(editor, 'dragenter', tableDrag('a'));
    fire(editor, 'dragleave', transfer({ 'text/plain': 'x' }));
    expect(carets(editor)).toHaveLength(1);
  });

  test('a drag that ends elsewhere takes the mark away at the dragend of the document', () => {
    const { editor } = attach('select * from ');
    document.body.appendChild(editor.container);
    fire(editor, 'dragenter', tableDrag('a'));
    expect(carets(editor)).toHaveLength(1);
    document.body.dispatchEvent(new Event('dragend', { bubbles: true }));
    expect(carets(editor)).toHaveLength(0);
    nextFrame();
    expect(carets(editor)).toHaveLength(0);
    editor.container.remove();
  });

  test('a mark that was taken away is not drawn by a frame that was still to come', () => {
    const { editor } = attach('select * from ');
    fire(editor, 'dragenter', tableDrag('a'), { x: 3, y: 0 });
    fire(editor, 'dragleave', tableDrag('a'));
    nextFrame();
    expect(carets(editor)).toHaveLength(0);
  });

  test('the drop writes the name at the pointer, puts the caret after it and focuses the editor', () => {
    const { editor } = attach('select 1;\nselect * from \nwhere x');
    fire(editor, 'dragenter', tableDrag('orders'), { x: 14, y: 1 });
    const e = fire(editor, 'drop', tableDrag('orders'), { x: 14, y: 1 });
    expect(e.defaultPrevented).toBe(true);
    expect(editor.text()).toBe('select 1;\nselect * from orders|\nwhere x');
    expect(editor.focus).toHaveBeenCalledTimes(1);
    expect(carets(editor)).toHaveLength(0);
  });

  test('several names are written comma separated in the order given', () => {
    const { editor } = attach('select * from ');
    fire(editor, 'drop', tableDrag('a', 'dbo.b', 'c'), { x: 14, y: 0 });
    expect(editor.text()).toBe('select * from a, dbo.b, c|');
  });

  test('a name is written for the dialect of the tab at the moment of the drop', () => {
    const { editor } = attach('select * from ');
    fire(editor, 'drop', tableDrag('Order Item'), { x: 14, y: 0 });
    expect(editor.text()).toBe('select * from [Order Item]|');
    editor.state.text = 'select * from ';
    tab.context = { ...tab.context, dialect: 'mysql' };
    fire(editor, 'drop', tableDrag('Order Item'), { x: 14, y: 0 });
    expect(editor.text()).toBe('select * from `Order Item`|');
  });

  test('a name is not glued to its neighbours', () => {
    const { editor } = attach('select * fromwhere x');
    fire(editor, 'drop', tableDrag('orders'), { x: 13, y: 0 });
    expect(editor.text()).toBe('select * from orders| where x');
    const second = attach('select * from where x');
    fire(second.editor, 'drop', tableDrag('orders'), { x: 14, y: 0 });
    expect(second.editor.text()).toBe('select * from orders| where x');
  });

  test('inside a comment or a string the names are written as the model has them', () => {
    const { editor } = attach('-- ');
    fire(editor, 'drop', tableDrag('Order Item'), { x: 3, y: 0 });
    expect(editor.text()).toBe('-- Order Item|');
    const string = attach("select 'a  b'", 'postgresql');
    fire(string.editor, 'drop', tableDrag('order'), { x: 10, y: 0 });
    expect(string.editor.text()).toBe("select 'a order| b'");
  });

  test('what stands at the drop position stays', () => {
    const { editor } = attach('select * from x');
    fire(editor, 'drop', tableDrag('orders'), { x: 14, y: 0 });
    expect(editor.text()).toBe('select * from orders| x');
  });

  test('data that is no list of names writes nothing, and the drop is still taken', () => {
    const { editor } = attach('select * from ');
    const bad = transfer({ [TABLE_DRAG_TYPE]: '{"names": 5}' });
    const e = fire(editor, 'drop', bad, { x: 14, y: 0 });
    expect(e.defaultPrevented).toBe(true);
    expect(editor.text()).toBe('select * from |');
    expect(editor.focus).not.toHaveBeenCalled();
  });
});

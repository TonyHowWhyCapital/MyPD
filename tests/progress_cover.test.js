/**
 * @jest-environment jsdom
 */
import { openProgress } from '../src/components/progressbar/cover';

jest.mock('../src/components/progressbar/style/index.less', () => ({}));
jest.mock('../src/components/progressbar/style/cover.less', () => ({}));

const cover = () => document.querySelector('[class$="-progress-cover"]');
const words = () => Array.from(cover().querySelector('[class$="-progress-cover-text"]').children)
  .map(el => el.textContent);
const width = () => cover().querySelector('[class$="-progressbar-content"]').style.width;

describe('the cover with a bar of progress', () => {
  test('opens at 0 % with its text, moves to where it is told, and goes away on close', () => {
    const progress = openProgress('Reading tables 0/7');
    expect(words()).toEqual(['Reading tables 0/7', '0%']);
    progress.set(62.14, 'Reading tables 5/7');
    expect(words()).toEqual(['Reading tables 5/7', '62%']);
    expect(width()).toBe('62%');
    progress.set(140, 'Adding');
    expect(words()).toEqual(['Adding', '100%']);
    progress.close();
    expect(cover()).toBeNull();
    progress.close();
    progress.set(10, 'late');
    expect(cover()).toBeNull();
  });
});

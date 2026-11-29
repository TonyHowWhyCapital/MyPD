// A cover over the window with a bar of how far a task has come: openLoading's spinner, for a task
// that can say where it is. Drawn in a node of its own under body, as openLoading is, so a page
// that is not React-owned by the caller can show it.
import React from 'react';
import ReactDOM from 'react-dom';
import Progressbar from './index';
import {getPrefix} from '../../lib/prefixUtil';
import './style/cover.less';

const Cover = ({percent, text}) => {
  const base = `${getPrefix()}-progress-cover`;
  return <div className={base}>
    <div className={`${base}-box`}>
      <div className={`${base}-text`}>
        <span>{text}</span>
        <span>{`${percent}%`}</span>
      </div>
      <Progressbar percent={percent} className={`${base}-bar`}/>
    </div>
  </div>;
};

/**
 * Shows the cover at 0 %.
 * @param {string} [text]
 * @returns {{set: (percent: number, text: string) => void, close: () => void}}
 *   `percent` is clamped to 0..100 and rounded; `close` may be called more than once
 */
export const openProgress = (text = '') => {
  const dom = document.createElement('div');
  document.body.appendChild(dom);
  const draw = (percent, words) => {
    ReactDOM.render(<Cover percent={percent} text={words}/>, dom);
  };
  draw(0, text);
  return {
    set: (percent, words) => {
      dom.parentNode && draw(Math.round(Math.min(100, Math.max(0, percent))), words);
    },
    close: () => {
      if (dom.parentNode) {
        ReactDOM.unmountComponentAtNode(dom);
        dom.parentNode.removeChild(dom);
      }
    },
  };
};

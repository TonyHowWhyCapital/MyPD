import React, { useRef, useEffect, useLayoutEffect, useState } from 'react';

import { Icon } from 'components';
import './style/index.less';
import {getPrefix} from '../../lib/prefixUtil';

const Item = ({prefix, m}) => <span className={`${prefix}-contextmenu-item`}>
  <Icon type={m.icon}/><span>{m.name}</span>
</span>;

// The children of an item, beside it: to the right of the menu, or to the left where the window
// has no room on the right, and lifted where they would leave its bottom
const SubMenu = ({prefix, items, onClick}) => {
  const ref = useRef(null);
  const [place, setPlace] = useState({ left: false, top: undefined });
  useLayoutEffect(() => {
    const sub = ref.current.getBoundingClientRect();
    const item = ref.current.parentNode.getBoundingClientRect();
    const over = item.top + sub.height - window.innerHeight;
    setPlace({
      left: item.right + sub.width > window.innerWidth,
      top: over > 0 ? -over : undefined,
    });
  }, []);
  return <ul
    ref={ref}
    className={`${prefix}-contextmenu-sub${place.left ? ` ${prefix}-contextmenu-sub-left` : ''}`}
    style={place.top === undefined ? undefined : { top: place.top }}
  >
    {items.map(c => (<li style={c.style} onClick={e => onClick(e, c)} key={c.key}>
      <Item prefix={prefix} m={c}/>
    </li>))}
  </ul>;
};

const ContextMenu = React.memo(({prefix, menuClick, menus = [], position = {left: 0, top: 0}}) => {
  const defaultShow = !!(position.left || position.top) && menus.length > 0;
  const contextRef = useRef(null);
  // the item whose children are shown, by its key
  const [open, setOpen] = useState(null);
  const currentPrefix = getPrefix(prefix);
  const _onBlur = () => {
    const contextDom = contextRef?.current;
    contextDom.setAttribute('class', `${currentPrefix}-contextmenu-hidden`);
    setOpen(null);
  };
  // Escape closes an open menu, as leaving it does, and is used up there
  const _onKeyDown = (e) => {
    const contextDom = contextRef?.current;
    if (e.key === 'Escape' && contextDom.classList.contains(`${currentPrefix}-contextmenu-show`)) {
      e.stopPropagation();
      _onBlur();
    }
  };
  const _menuClick = (e, m) => {
    _onBlur();
    menuClick && menuClick(e, m);
  };
  useEffect(() => {
    const contextDom = contextRef?.current;
    setOpen(null);
    if (defaultShow) {
      contextDom.setAttribute('class', `${currentPrefix}-contextmenu-show`);
      const rect = contextDom.getBoundingClientRect();
      if (window.document.body.clientHeight - rect.top < rect.height) {
       // 菜单内容向下溢出 重新调整坐标
        contextDom.style.top = `${window.document.body.clientHeight - rect.height}px`;
      }
    }
    contextDom.focus();
  }, [position]);
  return <div
    className={`${currentPrefix}-contextmenu-hidden`}
    onBlur={_onBlur}
    onKeyDown={_onKeyDown}
    style={{...position}}
    ref={contextRef}
    tabIndex='0'
  >
    <ul>
      {menus.map((m) => {
        // an item without children is what it always was: a click acts and closes the menu
        if (!m.children) {
          return <li
            style={m.style}
            onClick={e => _menuClick(e, m)}
            onMouseEnter={() => setOpen(null)}
            key={m.key}
          >
            <Item prefix={currentPrefix} m={m}/>
          </li>;
        }
        return <li
          style={m.style}
          className={`${currentPrefix}-contextmenu-parent`}
          onMouseEnter={() => setOpen(m.key)}
          onClick={() => setOpen(m.key)}
          key={m.key}
        >
          <Item prefix={currentPrefix} m={m}/>
          <i className={`${currentPrefix}-contextmenu-arrow fa fa-caret-right`}/>
          {open === m.key && <SubMenu
            prefix={currentPrefix}
            items={m.children}
            onClick={(e, c) => {
              // the item it is under would only open it again
              e.stopPropagation();
              _menuClick(e, c);
            }}
          />}
        </li>;
      })}
    </ul>
  </div>;
});

export default ContextMenu;

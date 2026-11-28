import React, { useEffect, useRef } from 'react';
import ReactDom from 'react-dom';
import { Button, FormatMessage } from 'components';

import { CONFIG } from '../../lib/variable';
import { ConfigContent } from '../../lib/context';
import Icon from '../icon';
import DragCom from '../dragcom';
import {getMemoryCache} from '../../lib/cache';
import { DialogScope, openDialogSource, titleText } from '../../lib/unsaved';
import './style/index.less';
import {getPrefix} from '../../lib/prefixUtil';

export const Modal = DragCom(React.memo(React.forwardRef(({prefix, title, onClose, focusFirst,
                    children, small, status, buttons = [], closeable = true, onEnter,
                    fullScreen, bodyStyle = {}, modalStyle = {}, contentStyle = {},
                    header, footerStyle }, forwardRef) => {
  const currentPrefix = getPrefix(prefix);
  const _iconClose = () => {
    onClose && onClose();
  };
  const ref = useRef(null);
  const fullScreenStyle = fullScreen ? { width: '100%', borderRadius: 0 } : {};
  const fullScreenModalStyle = fullScreen ? { borderRadius: 0, overflow: 'hidden' } : {};
  useEffect(() => {
    const { current } = ref;
    if (focusFirst) {
      const firstInput = current.querySelector('input');
      firstInput && firstInput.focus();
    } else {
      current && current.focus();
    }
  });
  // Dragging the corner grip resizes the dialog from its top-left corner.
  const startResize = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const container = e.currentTarget.parentElement;
    const rect = container.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY };
    container.style.left = `${rect.left}px`;
    container.style.top = `${rect.top}px`;
    container.classList.add(`${currentPrefix}-modal-container-resized`);
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const move = (ev) => {
      container.style.width = `${clamp(rect.width + ev.clientX - start.x, 320, window.innerWidth - rect.left)}px`;
      container.style.height = `${clamp(rect.height + ev.clientY - start.y, 160, window.innerHeight - rect.top)}px`;
    };
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && closeable) {
      // 按了键盘的返回键
      onClose && onClose();
    }
    if (e.key === 'Enter') {
      onEnter && onEnter();
    }
  };
  return (
    <div
      className={`${currentPrefix}-modal`}
      style={{...fullScreenModalStyle, ...modalStyle}}
      tabIndex='1'
      onKeyDown={onKeyDown}
      ref={ref}
      >
      <div
        className={`${currentPrefix}-modal-container ${small ? `${currentPrefix}-modal-header-small` : ''}`}
        ref={forwardRef}
        style={{...fullScreenStyle, ...bodyStyle}}
        >
        {header || <div
          className={`${currentPrefix}-modal-header`}
          >
          <div className={`${currentPrefix}-modal-header-title ${small ? `${currentPrefix}-modal-content-small-${status}` : ''}`}>{title}</div>
          {closeable && <Icon className={`${currentPrefix}-modal-header-icon`} type='fa-times' onClick={_iconClose}/>}
        </div>}
        <div
          className={`${currentPrefix}-modal-content ${small ? `${currentPrefix}-modal-content-small` : ''}`}
          style={contentStyle}
          >
          {children}
          <div
            className={`${currentPrefix}-modal-footer`}
            style={{display: buttons.length > 0 ? '' : 'none', ...footerStyle}}
            >
            {buttons}
          </div>
        </div>
        {!small && !fullScreen && <span
          className={`${currentPrefix}-modal-resize`}
          onMouseDown={startResize}
        />}
      </div>
    </div>
  );
})));

const modalInstance = {};
// `plain: true` in the parameters says nothing can be typed here that is not applied (message
// boxes and questions). Every other dialog counts as something the close guard asks about
// while it is open, so a dialog nobody thought about is never closed over silently.
export const openModal = (com, params) => {
  const dom = document.createElement('div');
  document.body.appendChild(dom);
  const counted = params.plain ? null : openDialogSource(() => titleText(params.title));
  const close = () => {
    const result = ReactDom.unmountComponentAtNode(dom);
    if (result) {
      counted && counted.end();
      if (params.id) {
        delete modalInstance[params.id];
      }
      dom.parentElement.removeChild(dom);
    }
  };
  if (params.id) {
    modalInstance[params.id]?.close();
    modalInstance[params.id] = {close};
  }
  const ModalCompose = () => {
    const { title, small, buttons, status, fullScreen, bodyStyle,
      modalStyle, contentStyle, closeable, focusFirst, onEnter, header, footerStyle  } = params;
    const _iconClose = () => {
      const { onClose, beforeClose } = params;
      if (beforeClose) {
        // 由调用方决定是否关闭（例如先确认未保存的修改）
        beforeClose(close);
        return;
      }
      onClose && onClose();
      close();
    };
    return (
      <ConfigContent.Provider value={getMemoryCache(CONFIG)}>
        <DialogScope.Provider value={counted && counted.scope}>
          <Modal
            onEnter={onEnter}
            closeable={closeable}
            modalStyle={modalStyle}
            bodyStyle={bodyStyle}
            contentStyle={contentStyle}
            fullScreen={fullScreen}
            status={status}
            small={small}
            title={title}
            onClose={_iconClose}
            buttons={buttons}
            focusFirst={focusFirst}
            header={header}
            footerStyle={footerStyle}
            >
            {com}
          </Modal>
        </DialogScope.Provider>
      </ConfigContent.Provider>
    );
  };
  ReactDom.render(<ModalCompose/>, dom);
  return {
    close,
  };
};

Modal.error = ({title, message, bodyStyle = {}, contentStyle = {}, id}) => {
  return openModal(<React.Fragment>
    <span style={{overflow: 'auto', padding: '5px 0px 15px 0px'}}>{message}</span>
  </React.Fragment>, {
    bodyStyle,
    contentStyle,
    title: <span><Icon type='fa-times'/>{title}</span>,
    small: true,
    plain: true,
    status: 'error',
    id,
  });
};

Modal.success = ({title, message, bodyStyle, contentStyle}) => {
  return openModal(<React.Fragment>
    <span style={{overflow: 'auto', padding: '5px 0px 15px 0px'}}>{message}</span>
  </React.Fragment>, {
    title: <span><Icon type='fa-check'/>{title}</span>,
    small: true,
    plain: true,
    status: 'success',
    bodyStyle,
    contentStyle,
  });
};

Modal.warring = ({title}) => {
  return openModal(title, {small: true, plain: true, status: 'error'});
};

Modal.info = ({title, message, bodyStyle, contentStyle, closeable, buttons}) => {
  return openModal(<React.Fragment>
    <div style={{overflow: 'auto', padding: '5px 0px 15px 0px'}}>{message}</div>
  </React.Fragment>, {
    title: <span><Icon type='fa-info'/>{title}</span>,
    small: true,
    plain: true,
    status: 'info',
    bodyStyle,
    contentStyle,
    closeable,
    buttons,
  });
};

Modal.confirm = ({title, message, onOk, onCancel: cancelCallback}) => {
  let modal = null;
  const onCancel = () => {
    modal && modal.close();
    cancelCallback && cancelCallback();
  };
  const onOK = () => {
    modal && modal.close();
    onOk && onOk();
  };
  modal = openModal(<React.Fragment>
    <span style={{overflow: 'auto', padding: '5px 0px 15px 0px'}}>{message}</span>
  </React.Fragment>, {
    small: true,
    plain: true,
    title: <span><Icon type='fa-question'/>{title}</span>,
    status: 'warring',
    // Esc and the x are a cancel too; without this the caller of onCancel waits for ever.
    onClose: onCancel,
    buttons: [
      <Button key='onOK' onClick={onOK} type='primary'>
        <FormatMessage id='button.ok'/>
      </Button>,
      <Button key='onCancel' onClick={onCancel}>
        <FormatMessage id='button.cancel'/>
      </Button>],
  });
};

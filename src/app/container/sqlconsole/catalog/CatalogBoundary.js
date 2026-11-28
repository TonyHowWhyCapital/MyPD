// The editor works whatever the sidebar is doing (the product's decision 4). A render of the tree
// that throws, from an answer nobody foresaw, ends here: the sidebar says so and offers to try
// again, and the tab around it goes on.
import React from 'react';
import { FormatMessage } from 'components';
import { getPrefix } from '../../../../lib/prefixUtil';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.catalog.${id}`, data });

export default class CatalogBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    const { children, width } = this.props;
    if (!error) {
      return children;
    }
    const base = `${getPrefix()}-sqlconsole-catalog`;
    return <div className={base} style={{ width, flex: 'none' }}>
      <div className={`${base}-empty`}>
        <span>{tr('crashed', { message: `${error.message || error}` })}</span>
        <a className={`${base}-note-link`} onClick={() => this.setState({ error: null })}>
          {tr('note.retry')}</a>
      </div>
    </div>;
  }
}

import React, { useEffect } from 'react';

// Placeholder until the query tab is built; it takes the props the tool-tab table passes.
const SqlConsole = ({ draftId, hasRender, hasDestory }) => {
  useEffect(() => {
    hasRender({});
    return () => hasDestory();
  }, []);
  return <div>{draftId}</div>;
};

export default SqlConsole;

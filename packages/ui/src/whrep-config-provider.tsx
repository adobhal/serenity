import React from 'react';
import { App as AntApp, ConfigProvider } from 'antd';
import { portalTheme, staffTheme } from './theme.js';

export type WhrepSurface = 'staff' | 'portal';

export function WhrepConfigProvider({
  surface,
  children,
}: {
  surface: WhrepSurface;
  children: React.ReactNode;
}) {
  const theme = surface === 'staff' ? staffTheme : portalTheme;
  return (
    <ConfigProvider theme={theme}>
      <AntApp message={{ maxCount: 3 }} notification={{ placement: 'topRight' }}>
        {children}
      </AntApp>
    </ConfigProvider>
  );
}
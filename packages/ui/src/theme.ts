import type { ThemeConfig } from 'antd';
import { theme } from 'antd';

/**
 * Brand tokens from warehouserepublic.com
 * @see https://www.warehouserepublic.com/
 */
export const whrepBrand = {
  primary: '#DD0914',
  primaryHover: '#B80711',
  ink: '#080C24',
  inkSoft: '#0B1828',
  accentBlue: '#1D4ED8',
  accentOrange: '#C2410C',
  pageBg: '#F4F6F8',
  surface: '#FFFFFF',
  surfaceAlt: '#F7F8FB',
  border: '#E1E4E9',
  textHeading: '#0A0A0A',
  textBody: '#4C5866',
  textMuted: '#98A7B8',
} as const;

/** @deprecated use whrepBrand */
export const whrepColors = whrepBrand;

const sharedToken: ThemeConfig['token'] = {
  colorPrimary: whrepBrand.primary,
  colorPrimaryHover: whrepBrand.primaryHover,
  colorInfo: whrepBrand.accentBlue,
  colorLink: whrepBrand.accentBlue,
  colorSuccess: '#0F766E',
  colorWarning: whrepBrand.accentOrange,
  colorError: whrepBrand.primary,
  colorText: whrepBrand.textHeading,
  colorTextSecondary: whrepBrand.textBody,
  colorTextTertiary: whrepBrand.textMuted,
  colorBgLayout: whrepBrand.pageBg,
  colorBgContainer: whrepBrand.surface,
  colorBorder: whrepBrand.border,
  borderRadius: 8,
  borderRadiusLG: 12,
  borderRadiusSM: 6,
  fontFamily:
    "'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif",
  fontSize: 14,
  lineHeight: 1.5,
  controlHeight: 38,
  boxShadow: '0 1px 2px rgba(8, 12, 36, 0.05)',
  boxShadowSecondary: '0 10px 30px rgba(8, 12, 36, 0.08)',
};

const sharedComponents: ThemeConfig['components'] = {
  Layout: {
    bodyBg: whrepBrand.pageBg,
    headerBg: whrepBrand.surface,
    headerHeight: 64,
    triggerBg: whrepBrand.ink,
  },
  Card: {
    borderRadiusLG: 12,
    paddingLG: 20,
    headerHeight: 56,
  },
  Table: {
    headerBg: whrepBrand.surfaceAlt,
    headerColor: whrepBrand.textBody,
    rowHoverBg: '#F3F5F9',
    cellPaddingBlock: 12,
    cellPaddingInline: 14,
  },
  Menu: {
    itemBorderRadius: 8,
    itemMarginInline: 10,
    itemHeight: 40,
  },
  Button: {
    primaryShadow: 'none',
    defaultShadow: 'none',
    borderRadius: 8,
    fontWeight: 600,
    controlHeight: 38,
  },
  Input: {
    activeShadow: '0 0 0 3px rgba(221, 9, 20, 0.12)',
    hoverBorderColor: '#C5CDD6',
  },
  Select: {
    optionSelectedBg: '#FDECEE',
  },
  Tag: {
    borderRadiusSM: 999,
  },
  Statistic: {
    titleFontSize: 12,
    contentFontSize: 22,
  },
};

export const staffTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...sharedToken,
    colorLinkHover: whrepBrand.primary,
  },
  components: {
    ...sharedComponents,
    Layout: {
      ...sharedComponents.Layout,
      siderBg: whrepBrand.ink,
    },
    Menu: {
      ...sharedComponents.Menu,
      darkItemBg: 'transparent',
      darkSubMenuItemBg: 'transparent',
      darkItemColor: 'rgba(255, 255, 255, 0.7)',
      darkItemHoverColor: '#FFFFFF',
      darkItemHoverBg: 'rgba(255, 255, 255, 0.06)',
      darkItemSelectedColor: '#FFFFFF',
      darkItemSelectedBg: 'rgba(221, 9, 20, 0.92)',
      darkGroupTitleColor: 'rgba(255, 255, 255, 0.38)',
    },
  },
};

export const portalTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...sharedToken,
    colorLinkHover: whrepBrand.primary,
  },
  components: {
    ...sharedComponents,
    Layout: {
      ...sharedComponents.Layout,
      headerBg: '#FFFFFF',
      headerHeight: 72,
    },
    Menu: {
      ...sharedComponents.Menu,
      horizontalItemSelectedColor: whrepBrand.primary,
      itemSelectedColor: whrepBrand.primary,
      itemHoverColor: whrepBrand.primary,
    },
  },
};
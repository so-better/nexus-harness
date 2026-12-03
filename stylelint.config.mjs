/* Stylelint 配置：标准规则 + Vue/Less 自定义语法。 */

export default {
  extends: ['stylelint-config-standard'],
  ignoreFiles: [
    '**/node_modules/**',
    '**/out/**',
    '**/dist/**',
    '**/build/**',
    // 宣传站为独立静态页，不遵循应用组件的样式规范
    'apps/web/**'
  ],
  overrides: [
    {
      files: ['**/*.vue'],
      customSyntax: 'postcss-html'
    },
    {
      files: ['**/*.less'],
      customSyntax: 'postcss-less'
    }
  ],
  rules: {
    'selector-class-pattern': null,
    'selector-pseudo-class-no-unknown': [true, { ignorePseudoClasses: ['deep'] }],
    'custom-property-pattern': null
  }
};

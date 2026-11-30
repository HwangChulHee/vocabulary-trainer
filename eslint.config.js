import tseslint from 'typescript-eslint'
export default [{ ignores: ['dist/**', '.private/**'] }, ...tseslint.configs.recommended]

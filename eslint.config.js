import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'app.js', 'node_modules/**/*'] 
  },
  {
    files: ['firestore.rules'],
    plugins: {
      'firebase-security-rules': firebaseRulesPlugin
    }
  },
  firebaseRulesPlugin.configs['flat/recommended']
];

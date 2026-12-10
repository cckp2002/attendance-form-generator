import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { SignPage } from './components/SignPage';
import { parseLink } from './lib/sign/api';
import './styles.css';

// 서명 링크(#/sign/…)로 들어오면 학생·학부모용 서명 화면, 아니면 교사용 프로그램
const link = parseLink(location.hash);

createRoot(document.getElementById('root')!).render(
  <StrictMode>{link ? <SignPage token={link.token} serverUrl={link.serverUrl} role={link.role} /> : <App />}</StrictMode>,
);

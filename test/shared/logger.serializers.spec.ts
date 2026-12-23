import {
  clientIp,
  extraLogFields,
  requestLogFields,
  sanitizeUrl,
} from '../../src/shared/infrastructure/logger/logger.serializers';

describe('logger serializers (ADR-0028, шаг 1)', () => {
  describe('sanitizeUrl', () => {
    it('маскирует одноразовый токен в пути', () => {
      // Токен смены контакта — 43 символа base64url, ходит в пути.
      const token = 'NWGYNGn6jkWfZksL9Vmiio7DzujlN8xqA1xH7cez7J';

      expect(sanitizeUrl(`/api/v1/users/me/contact-change/${token}/status`)).toBe(
        '/api/v1/users/me/contact-change/[REDACTED]/status',
      );
    });

    it('оставляет UUID — это идентификаторы, не секреты', () => {
      const uuid = '8b4c4a2e-7f7b-4e0d-9f5d-1c2b3a4d5e6f';

      expect(sanitizeUrl(`/api/v1/users/${uuid}`)).toBe(`/api/v1/users/${uuid}`);
      expect(sanitizeUrl(`/api/v1/auth/phone/call/${uuid}`)).toBe(
        `/api/v1/auth/phone/call/${uuid}`,
      );
    });

    it('вырезает query целиком: там бывают токены и коды', () => {
      expect(sanitizeUrl('/api/v1/auth/sign-in?token=secret')).toBe(
        '/api/v1/auth/sign-in?[REDACTED]',
      );
    });

    it('короткие сегменты не трогает', () => {
      expect(sanitizeUrl('/api/v1/users/me')).toBe('/api/v1/users/me');
      expect(sanitizeUrl('/api/v1/health')).toBe('/api/v1/health');
    });
  });

  describe('clientIp', () => {
    it('берёт `req.ip` (express уже учёл `trust proxy`)', () => {
      expect(clientIp({ ip: '203.0.113.7', socket: { remoteAddress: '10.0.0.2' } })).toBe(
        '203.0.113.7',
      );
    });

    it('падает обратно на адрес сокета', () => {
      expect(clientIp({ socket: { remoteAddress: '10.0.0.3' } })).toBe('10.0.0.3');
    });

    it('без адреса возвращает undefined', () => {
      expect(clientIp({})).toBeUndefined();
    });
  });

  describe('requestLogFields', () => {
    it('оставляет method/url/id и не тащит заголовки', () => {
      const fields = requestLogFields({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        id: 42,
        headers: { authorization: 'Bearer secret' },
      });

      expect(fields).toEqual({ method: 'POST', url: '/api/v1/auth/sign-in', id: 42 });
    });
  });

  describe('extraLogFields', () => {
    const request = {
      user: { sub: 'a1b2c3d4-0000-4000-8000-000000000001' },
      ip: '203.0.113.7',
    };

    it('успешный запрос: userId есть, IP нет (PII только на ошибках)', () => {
      expect(extraLogFields(request, 200)).toEqual({
        userId: 'a1b2c3d4-0000-4000-8000-000000000001',
      });
    });

    it('ошибка 4xx: добавляется IP — нужен для разбора неудачных входов', () => {
      expect(extraLogFields(request, 401)).toEqual({
        userId: 'a1b2c3d4-0000-4000-8000-000000000001',
        ip: '203.0.113.7',
      });
    });

    it('ошибка 5xx: IP тоже пишем', () => {
      expect(extraLogFields(request, 503)).toHaveProperty('ip', '203.0.113.7');
    });

    it('анонимный запрос: userId отсутствует, ошибка даёт только IP', () => {
      expect(extraLogFields({ ip: '198.51.100.9' }, 401)).toEqual({
        ip: '198.51.100.9',
      });
    });

    it('анонимный успешный запрос не даёт ни userId, ни IP', () => {
      expect(extraLogFields({}, 200)).toEqual({});
    });
  });
});

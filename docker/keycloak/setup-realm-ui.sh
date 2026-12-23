#!/bin/sh
# Настройка интерфейса реалма: тема app, русский язык и лимиты сессий 30/90 (ADR-0029, DEPLOYMENT §12).
#
# Идемпотентно: можно запускать сколько угодно раз, значения просто перезаписываются.
# Внутри контейнера Keycloak, локальный порт 8080, админ берётся из bootstrap-переменных
# (KC_BOOTSTRAP_ADMIN_USERNAME / KC_BOOTSTRAP_ADMIN_PASSWORD — их передаёт compose).
#
#   docker compose exec -T keycloak /opt/keycloak/bin/setup-realm-ui.sh
#
# Зачем скрипт, а не «руками в консоли»: реалм создаётся вручную (§7 DEPLOYMENT), и
# без такого шага настройки темы/языка/лимитов сессий не воспроизводимы при переустановке.
#
# APP_SITE_URL / APP_SITE_NAME (ссылка «← Вернуться на сайт» и отображаемое имя
# реалма) подставляются в theme.properties здесь же: тема копируется в образ на
# этапе сборки, а значения у каждой инсталляции свои.

set -eu

KCADM=/opt/keycloak/bin/kcadm.sh
REALM="${KEYCLOAK_REALM:-app}"
SERVER="http://localhost:8080"
SITE_URL="${APP_SITE_URL:-http://localhost:3000}"
SITE_NAME="${APP_SITE_NAME:-App}"
THEME_DIR=/opt/keycloak/themes/app

: "${KC_BOOTSTRAP_ADMIN_USERNAME:?KC_BOOTSTRAP_ADMIN_USERNAME is required}"
: "${KC_BOOTSTRAP_ADMIN_PASSWORD:?KC_BOOTSTRAP_ADMIN_PASSWORD is required}"

echo "keycloak: настраиваю реалм ${REALM} (тема app, русский язык, сайт ${SITE_URL})"

# Параметры темы: перезаписываем значения ключей (идемпотентно — при повторном
# запуске с новыми env-значениями файлы обновляются).
sed -i "s|^appSiteUrl=.*|appSiteUrl=${SITE_URL}|" "${THEME_DIR}/login/theme.properties"
sed -i "s|^appSiteName=.*|appSiteName=${SITE_NAME}|" "${THEME_DIR}/login/theme.properties"
sed -i "s|^kcLogoLink=.*|kcLogoLink=${SITE_URL}|" "${THEME_DIR}/login/theme.properties"
sed -i "s|^appSiteUrl=.*|appSiteUrl=${SITE_URL}|" "${THEME_DIR}/email/theme.properties"
sed -i "s|^appSiteName=.*|appSiteName=${SITE_NAME}|" "${THEME_DIR}/email/theme.properties"

"$KCADM" config credentials \
  --server "$SERVER" \
  --realm master \
  --user "$KC_BOOTSTRAP_ADMIN_USERNAME" \
  --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null

# loginTheme — страница входа, emailTheme — письма Keycloak (подтверждение e-mail,
# сброс/установка пароля). Русский включаем через i18n: Keycloak поставляет
# messages_ru.properties, своих переводов не держим. defaultLocale=ru — язык по
# умолчанию, en остаётся для тех, у кого браузер английский.
"$KCADM" update "realms/${REALM}" \
  -s loginTheme=app \
  -s emailTheme=app \
  -s internationalizationEnabled=true \
  -s 'supportedLocales=["ru","en"]' \
  -s defaultLocale=ru \
  -s "displayName=${SITE_NAME}" \
  -s "displayNameHtml=<strong>${SITE_NAME}</strong>"

# Лимиты сессий реалма (долгая сессия 30/90, DEPLOYMENT §12): SSO idle 30 дней,
# SSO max 90 дней, access-токен 5 минут. Идемпотентно, как и тема.
"$KCADM" update "realms/${REALM}" \
  -s ssoSessionIdleTimeout=2592000 \
  -s ssoSessionMaxLifespan=7776000 \
  -s accessTokenLifespan=300

echo "keycloak: готово — страница входа: ${SERVER}/realms/${REALM}/account"

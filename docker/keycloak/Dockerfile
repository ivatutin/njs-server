# syntax=docker/dockerfile:1.7

# Оптимизированный образ Keycloak: build step (`kc.sh build`) кэширует
# конфигурацию на этапе сборки образа, поэтому в проде можно запускаться с
# `start --optimized` (см. docker-compose.prod.yml) без сборки на старте.
# Схема — из официального гайда: https://www.keycloak.org/server/containers
#
# Базовый образ переопределяется (Docker Hub-зеркало официального образа —
# для сетей, где CDN quay.io недоступен):
#   KEYCLOAK_IMAGE=docker.io/keycloak/keycloak:26.8.0 docker compose build keycloak
ARG KEYCLOAK_IMAGE=quay.io/keycloak/keycloak:26.8.0

# ---- builder: фиксируем build-time опции (health/metrics + вендор БД) ----
FROM ${KEYCLOAK_IMAGE} AS builder

# Build-time опции: их значения должны совпадать с рантаймом
ENV KC_HEALTH_ENABLED=true \
    KC_METRICS_ENABLED=true \
    KC_DB=postgres

WORKDIR /opt/keycloak
RUN /opt/keycloak/bin/kc.sh build

# ---- runtime: копируем результат build поверх чистого образа ----
FROM ${KEYCLOAK_IMAGE}

COPY --from=builder /opt/keycloak/ /opt/keycloak/

# Кастомная тема (логин + письма): русский интерфейс и ссылки на сайт (ADR-0029).
# Кладём в themes/app — штатное место поиска тем; parent=keycloak/base, поэтому
# вид и разметка остаются штатными, переопределены только футер и стили.
COPY --chown=keycloak:root docker/keycloak/themes/ /opt/keycloak/themes/

# Идемпотентная настройка реалма: тема, язык, отображаемое имя, ссылки на сайт.
# Запуск: docker compose exec -T keycloak /opt/keycloak/bin/setup-realm-ui.sh
COPY --chown=keycloak:root docker/keycloak/setup-realm-ui.sh /opt/keycloak/bin/setup-realm-ui.sh

# Рантайм-опции (KC_DB_URL, KC_DB_USERNAME/PASSWORD, bootstrap-админ, heap)
# приходят из docker-compose.yml — в образ не зашиваем
ENV KC_DB=postgres
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]

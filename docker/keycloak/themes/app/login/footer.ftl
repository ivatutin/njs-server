<#macro content>
<#--
  Футер страницы входа (переопределяем base/login/footer.ftl — это штатная точка
  расширения, её вызывает template.ftl). Задача: из Keycloak всегда можно вернуться
  на сайт, не закрывая вкладку и не вспоминая адрес.

  Адрес берём из theme.properties (appSiteUrl/appSiteName) — чтобы менять его в одном месте.
-->
<div class="app-footer">
  <a class="app-footer__link" href="${properties.appSiteUrl}">
    ← Вернуться на ${properties.appSiteName}
  </a>
</div>
</#macro>

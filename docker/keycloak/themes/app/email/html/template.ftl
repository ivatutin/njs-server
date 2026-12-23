<#macro emailLayout>
<#--
  Общий подвал (наследуем base/email/html/template.ftl, ADR-0029).
  Одно место для подписи всех html-писем Keycloak: email-verification,
  executeActions и любые будущие письма не правятся по отдельности.

  Адрес берём из theme.properties (appSiteUrl/appSiteName).
-->
<html lang="${locale.language}" dir="${(ltr)?then('ltr','rtl')}">
<body>
    <#nested>
    <hr style="border:0;border-top:1px solid #e5e7eb;margin:24px 0 12px" />
    <p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6b7280;margin:0">
        ${properties.appSiteName}.<br />
        <a href="${properties.appSiteUrl}" style="color:#0f766e;text-decoration:none;font-weight:600">
            Перейти на сайт
        </a>
    </p>
</body>
</html>
</#macro>

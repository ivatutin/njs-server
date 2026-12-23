<#ftl output_format="plainText">
${msg("emailVerificationBody",link, linkExpiration, realmName, linkExpirationFormatter(linkExpiration))}

--
${properties.appSiteName}
Перейти на сайт: ${properties.appSiteUrl}

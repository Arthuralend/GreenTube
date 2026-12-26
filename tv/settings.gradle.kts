pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "GreenTube"
// app — для ТВ, phone — для телефонов, core — общее: патчи, скачивание, плеер, панель.
include(":core", ":app", ":phone")
project(":phone").projectDir = file("../phone")

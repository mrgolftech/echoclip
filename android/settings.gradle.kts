// Copyright (c) 2026 mrgolftech / EchoClip STUDIO. All Rights Reserved. Non-Commercial Use Only.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "EchoClip"
include(":app")

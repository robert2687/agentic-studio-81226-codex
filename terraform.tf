terraform {
  required_version = "1.17.3"

  cloud {
    organization = "RMD26"

    workspaces {
      name = "agentic"
    }
  }
}

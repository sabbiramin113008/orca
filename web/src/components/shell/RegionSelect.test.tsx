import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { RegionSelect } from "@/components/shell/RegionSelect"
import { renderPage } from "@/test/render"

describe("RegionSelect", () => {
  it("shows the region in use and lists the others, marking the default", async () => {
    renderPage(<RegionSelect />, { region: "eu-west-1" })
    const trigger = await screen.findByRole("button", { name: /Region eu-west-1/ })
    expect(trigger).toHaveTextContent("eu-west-1")
    await userEvent.click(trigger)
    expect(await screen.findByRole("menuitem", { name: /us-east-1\s*default/ })).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: /ap-south-1/ })).toBeInTheDocument()
  })

  it("puts the chosen region in the URL, and removes it again for the default", async () => {
    const { router } = renderPage(<RegionSelect />)
    await userEvent.click(await screen.findByRole("button", { name: /Region us-east-1/ }))
    await userEvent.click(await screen.findByRole("menuitem", { name: /eu-central-1/ }))
    expect(router.state.location.search).toMatchObject({ region: "eu-central-1" })
    await userEvent.click(await screen.findByRole("button", { name: /Region/ }))
    await userEvent.click(await screen.findByRole("menuitem", { name: /us-east-1\s*default/ }))
    expect(router.state.location.search).not.toHaveProperty("region")
  })
})

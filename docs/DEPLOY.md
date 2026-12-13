# Deploy FrameMark

Run these steps from the repository root with a Node.js version supported by the current Forge CLI and an authenticated Forge CLI session. Run `npm ci` to install the project dependencies. The installer needs admin access to the target Jira Cloud site.

## Manifest sources

`npm run variant:sharing` and `npm run variant:marketplace` both replace the root `manifest.yml`. Edit [the shared template](../manifests/template.yml) for changes that apply to both apps. Save each registered Forge app ID in its own [sharing](../manifests/sharing.json) or [Marketplace](../manifests/marketplace.json) override so it survives regeneration.

The suffix in each override identifies the registration in Developer Console. Use the name printed by the generator when registering an app or renaming it in Developer Console. Both registrations use the same Jira module titles. [Manage your Forge apps](https://developer.atlassian.com/platform/forge/manage-your-apps/)

## Direct sharing variant

1. Run `npm run variant:sharing`. For an existing registration, save its app ID in `manifests/sharing.json`. For a new registration, run `forge register "FrameMark"`, then copy the `app.id` that Forge writes to `manifest.yml` into `manifests/sharing.json`.
2. Regenerate, check the printed app ID, and deploy the unlicensed app to production.

   ```sh
   npm run variant:sharing
   npm run build:forge
   forge lint
   forge deploy --environment production
   ```

3. Open [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/), select the sharing registration, then go to **Distribution → Distribution controls → Edit**. Select **Sharing**, fill in the distribution details, and save. Select **Jira** as the only app for the installation link and copy the link.
4. Have the site admin open the link, select their Jira Cloud site, review the requested access and confirm the install. Follow [Add the approval gate](#add-the-approval-gate) on that site. [Forge Sharing instructions](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app)

The sharing manifest retains optional Confluence compatibility for the guideline demo. The Jira-only link installs the base review workflow. The Confluence demo requires a separate connection on a site with Confluence. [Walkthrough](WALKTHROUGH.md#optional-checks)

### Development preview

With the sharing registration selected, build and install on a site you administer.

```sh
npm run variant:sharing
npm run build:forge
forge lint
forge deploy --environment development
forge install --environment development --site YOUR-SITE.atlassian.net --product Jira
forge eligibility
```

For a provisioned Rovo demo site, use `forge site provision` and pass `--demo-site` to `forge install`. [Forge demo sites](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/)

## Marketplace variant

1. Run `npm run variant:marketplace`. For a new registration, run `forge register "FrameMark (Marketplace)"` and copy the new `app.id` from `manifest.yml` into `manifests/marketplace.json`. If this variant already has a registration, save its ID in the override and skip registration. Confirm it differs from the sharing ID. [Forge register](https://developer.atlassian.com/platform/forge/cli-reference/register/)
2. Regenerate, check the printed app ID, and build and lint the Marketplace app.

   ```sh
   npm run variant:marketplace
   npm run build:forge
   forge lint
   ```

   The Jira modules determine single-product compatibility because this variant omits `app.compatibility`. The listing uses Forge's default unlicensed configuration and the **Free** payment model. The shared guideline action can report that Confluence is unavailable on this variant. [App compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/) · [Forge listing and licensing](https://developer.atlassian.com/platform/marketplace/listing-forge-apps/)

3. Preview on a test site before submitting the listing. Replace `YOUR-SITE.atlassian.net` with the test site's hostname, then follow [Add the approval gate](#add-the-approval-gate) there.

   ```sh
   forge deploy --environment development
   forge install --environment development --site YOUR-SITE.atlassian.net --product Jira
   ```

4. Deploy the same variant to production.

   ```sh
   forge deploy --environment production
   ```

5. In Developer Console, open the Marketplace registration and set **Distribution → Distribution controls → Edit** to **Sharing** for Jira. Use the published Developer Space that owns the registration. If the space is new, publish it to create its Marketplace partner profile. [Publish a Developer Space](https://developer.atlassian.com/platform/forge/developer-space/publish-developer-space/)
6. In Marketplace, choose **Publish a new app** from your profile menu. Select that space as the **Vendor** and pick **FrameMark (Marketplace)** under **Choose a Forge app**. Create a public Jira Cloud listing and set the payment model to **Free**. Add your listing copy, screenshots, and policy URLs from `site/`, complete the Privacy and Security tab, and submit the listing for review. [Create and link a Forge listing](https://developer.atlassian.com/platform/marketplace/onboarding-hub/launch/create-your-marketplace-listing-and-link-your-forge-app/)
7. After approval, a site admin opens the public Marketplace listing, selects **Get it now**, selects the target Jira Cloud site and confirms installation. Follow [Add the approval gate](#add-the-approval-gate) for the production install. [Install Marketplace apps](https://support.atlassian.com/organization-administration/docs/installing-and-managing-app-access/)

## Add the approval gate

After installing either variant, open **FrameMark → Set up approval gate** in a company-managed Jira project. FrameMark shows a transition picker when Jira returns names. The workflow editor is the source of truth if this installation cannot read validator settings. A Jira admin adds the gate to each transition that should require a cleared video review.

1. In a company-managed project, go to **Project settings → Workflows** and open the review work item type's dedicated launch workflow in Jira's **new workflow editor**. Select the transition that releases the work, such as **In Review** to **Accepted** (or **Any status → Done** in a disposable test project).
2. On that transition, choose **Add rule → Validate details**, select **FrameMark approval gate**, and publish the workflow. Reopen the published workflow to confirm the validator appears on that exact transition. Ordinary Jira work items without a registered FrameMark cut (and FrameMark's own note sub-tasks) pass the gate untouched, so the validator is safe on shared project workflows as well as dedicated launch workflows. [Edit workflow rules](https://support.atlassian.com/jira-cloud-administration/docs/edit-an-issue-workflow/) · [Forge workflow validator](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/)
3. Open the FrameMark demo and run the selected transition with the price P0 still open on Cut v2. Jira should show the price sub-task key and missing roles. Verify the fixes on Cut v3, sign all three roles and retry the same transition. [Full demo walkthrough](WALKTHROUGH.md)

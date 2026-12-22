#!/usr/bin/env bash
# Gives the dashboard, the builds and each tenant app an account of their own, instead of the
# project's default compute account. See src/lib/gcp/tenant-identity.ts.
#
#   GCP_PROJECT=my-project ./scripts/setup-identities.sh accounts
#
# Prints the commands. Add APPLY=1 to run them. Do the steps in this order, and check the
# dashboard and the apps after each one:
#
#   accounts            create the three accounts. Changes nothing that is running.
#   dashboard           run the dashboard as its own account, builds as theirs, and move ONE app
#                       (FIRST_APP=<project id>). Deploy that app again and test it.
#   all-apps            use own accounts for every app. Deploy each of them again.
#   finish              take the wide roles away from the default compute account. Only when
#                       'status' shows no service and no trigger on that account any more.
#   status              show which account each service and build trigger uses.
#   undo                put the dashboard and the settings back.
set -euo pipefail

P="${GCP_PROJECT:?Set GCP_PROJECT}"
R="${GCP_REGION:-asia-south1}"
SERVICE="${DASHBOARD_SERVICE:-deployify}"
NUMBER="$(gcloud projects describe "$P" --format='value(projectNumber)')"
COMPUTE="${NUMBER}-compute@developer.gserviceaccount.com"
PLATFORM="deployify-platform@${P}.iam.gserviceaccount.com"
BUILD="deployify-build@${P}.iam.gserviceaccount.com"
RELEASE="deployify-release@${P}.iam.gserviceaccount.com"

run() {
  printf '+ %s\n' "$*"
  if [ "${APPLY:-}" = 1 ]; then "$@" > /dev/null; fi
}
role() { run gcloud projects add-iam-policy-binding "$P" --member="serviceAccount:$1" --role="$2" --condition=None --quiet; }
may_use() { run gcloud iam service-accounts add-iam-policy-binding "$2" --project "$P" --member="serviceAccount:$1" --role=roles/iam.serviceAccountUser --quiet; }

case "${1:-}" in
  accounts)
    run gcloud services enable iam.googleapis.com --project "$P"
    for name in platform build release; do
      gcloud iam service-accounts describe "deployify-$name@${P}.iam.gserviceaccount.com" --project "$P" > /dev/null 2>&1 ||
        run gcloud iam service-accounts create "deployify-$name" --project "$P" --display-name "Deployify $name"
    done
    # The dashboard: what it has today through the compute account, plus managing app accounts.
    for r in editor run.admin cloudbuild.builds.editor secretmanager.admin iam.serviceAccountAdmin iam.serviceAccountUser; do role "$PLATFORM" "roles/$r"; done
    # Tenant builds: push an image and deploy it. They may act only as accounts named one by one.
    for r in run.admin artifactregistry.writer logging.logWriter storage.objectUser; do role "$BUILD" "roles/$r"; done
    may_use "$BUILD" "$COMPUTE" # until every app has its own account; 'finish' removes it
    # Builds of the dashboard itself.
    for r in run.admin artifactregistry.writer logging.logWriter; do role "$RELEASE" "roles/$r"; done
    may_use "$RELEASE" "$PLATFORM"
    ;;
  dashboard)
    : "${FIRST_APP:?Set FIRST_APP to the project id of the app to move first}"
    run gcloud run services update "$SERVICE" --project "$P" --region "$R" --service-account "$PLATFORM" \
      --update-env-vars "^##^TENANT_IDENTITY_MODE=per-project##TENANT_IDENTITY_PROJECTS=${FIRST_APP}##GCP_BUILD_SERVICE_ACCOUNT=${BUILD}"
    echo "Now set the build trigger of the dashboard to use ${RELEASE} (Cloud Build > Triggers > Edit > Service account)."
    ;;
  all-apps)
    run gcloud run services update "$SERVICE" --project "$P" --region "$R" --update-env-vars "TENANT_IDENTITY_PROJECTS=*"
    echo "Now deploy every app again."
    ;;
  status)
    gcloud run services list --project "$P" --format='table(metadata.name, spec.template.spec.serviceAccountName:label=ACCOUNT)'
    gcloud builds triggers list --project "$P" --format='table(name, serviceAccount.basename():label=ACCOUNT)'
    ;;
  finish)
    if gcloud run services list --project "$P" --format='value(spec.template.spec.serviceAccountName)' | grep -qxF "$COMPUTE"; then
      echo "Some services still run as the compute account. See: $0 status" >&2; exit 1
    fi
    if gcloud builds triggers list --project "$P" --format='value(serviceAccount.basename())' | grep -qxF "$COMPUTE"; then
      echo "Some build triggers still use the compute account. See: $0 status" >&2; exit 1
    fi
    for r in editor run.admin iam.serviceAccountUser cloudbuild.builds.editor; do
      run gcloud projects remove-iam-policy-binding "$P" --member="serviceAccount:$COMPUTE" --role="roles/$r" --condition=None --quiet
    done
    run gcloud iam service-accounts remove-iam-policy-binding "$COMPUTE" --project "$P" --member="serviceAccount:$BUILD" --role=roles/iam.serviceAccountUser --quiet
    ;;
  undo)
    run gcloud run services update "$SERVICE" --project "$P" --region "$R" --service-account "$COMPUTE" \
      --remove-env-vars TENANT_IDENTITY_MODE,TENANT_IDENTITY_PROJECTS,GCP_BUILD_SERVICE_ACCOUNT
    echo "An app that was moved keeps its own account, which goes on working."
    ;;
  *) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
[ "${APPLY:-}" = 1 ] || [ "$1" = status ] || echo "Nothing was changed. Run again with APPLY=1 to do this."

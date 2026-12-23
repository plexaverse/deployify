import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Notice } from '@/components/Notice';
import { buttonVariants } from '@/components/ui/button';
import { getSession } from '@/lib/auth';
import { getInviteByToken, getTeamById } from '@/lib/db';
import JoinButton from './JoinButton';

interface JoinPageProps {
    searchParams: Promise<{ token?: string }>;
}

function Problem({ title, text }: { title: string; text: string }) {
    return (
        <Notice title={title} text={text}>
            <Link href="/" className={buttonVariants({ size: 'lg' })}>Go to Deployify</Link>
        </Notice>
    );
}

export default async function JoinPage({ searchParams }: JoinPageProps) {
    const { token } = await searchParams;

    if (!token) {
        return <Problem title="This link is not complete." text="Open the link from the invite email again, or copy all of it." />;
    }

    const session = await getSession();

    if (!session) {
        redirect(`/login?callbackUrl=${encodeURIComponent(`/join?token=${token}`)}`);
    }

    const invite = await getInviteByToken(token);

    if (!invite) {
        return <Problem title="This invite does not work." text="It may have been used already or cancelled. Ask the person who invited you to send a new one." />;
    }

    if (invite.expiresAt < new Date()) {
        return <Problem title="This invite has expired." text="Ask the person who invited you to send a new one. It takes them a few seconds in Settings." />;
    }

    const team = await getTeamById(invite.teamId);

    if (!team) {
        return <Problem title="This team is gone." text="The team that invited you was deleted." />;
    }

    return (
        <Notice
            title={`Join ${team.name}.`}
            text={`You have been invited to work with ${team.name} on Deployify. Accept to see the team’s projects and deploys.`}
            foot="Not expecting this? You can close the page and nothing changes."
        >
            <JoinButton token={token} />
        </Notice>
    );
}

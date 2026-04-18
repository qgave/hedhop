import { getRouteComponent } from '../request/context';

export type BodyProps = { children?: React.ReactNode };

export const Body = ({ children }: BodyProps) => {
    const content = children ?? getRouteComponent();
    return (
        <body>
            <div id="eidra">{content}</div>
        </body>
    );
};
